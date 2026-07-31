/**
 * background.js - 语雀文档下载助手 Service Worker
 * 核心职责：消息路由、页面数据提取（executeScript MAIN world）、API 请求代理、下载管理
 */
'use strict';

// ========== 工具函数 ==========

/** 从 URL 中解析语雀 host */
function getYuqueHost(url) {
  try {
    return new URL(url).origin;
  } catch {
    return 'https://www.yuque.com';
  }
}

/** 解析语雀链接：提取 group_login, book_slug, doc_slug */
function parseYuqueUrl(url) {
  try {
    const u = new URL(url);
    // https://www.yuque.com/{group}/{book}[/{doc}]
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      return {
        host: u.origin,
        group: parts[0],
        bookSlug: parts[1],
        docSlug: parts[2] || null
      };
    }
    return null;
  } catch {
    return null;
  }
}

// ========== 页面数据提取 ==========

/** 通过 executeScript 注入 MAIN world 提取 window.appData */
async function extractAppData(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: () => {
        const appData = (typeof window !== 'undefined' && window.appData) ? window.appData : null;
        if (!appData) return { type: 'no_data', error: 'window.appData 不存在，请确认已打开语雀页面' };

        const cond = appData.matchCondition || {};
        const isDoc = cond.fileType === 'Doc' || (appData.doc && appData.doc._serializer === 'web.doc_detail');
        const isBook = cond.page === 'bookOverview';

        // 清理 toc 数据（去除循环引用和不可序列化的字段）
        function cleanToc(toc) {
          if (!Array.isArray(toc)) return [];
          return toc.map(node => ({
            type: node.type,
            title: node.title,
            uuid: node.uuid,
            url: node.url,
            doc_id: node.doc_id,
            parent_uuid: node.parent_uuid,
            child_uuid: node.child_uuid,
            sibling_uuid: node.sibling_uuid,
            level: node.level,
            children: node.children ? cleanToc(node.children) : []
          }));
        }

        return {
          type: isDoc ? 'doc' : isBook ? 'book' : 'unknown',
          book: appData.book ? {
            id: appData.book.id,
            name: appData.book.name,
            slug: appData.book.slug,
            namespace: appData.book.namespace,
            itemsCount: appData.book.items_count,
            toc: cleanToc(appData.book.toc || [])
          } : null,
          doc: appData.doc ? {
            id: appData.doc.id,
            title: appData.doc.title,
            slug: appData.doc.slug,
            bookId: appData.doc.book_id,
            format: appData.doc.format
          } : null,
          me: appData.me ? {
            login: appData.me.login,
            name: appData.me.name
          } : null,
          spaceHost: appData.space ? appData.space.host : null
        };
      }
    });
    return results[0].result;
  } catch (err) {
    return { type: 'error', error: err.message };
  }
}

// ========== Yuque API 请求 ==========

/** 调用语雀内部 API 获取文档 Markdown 内容 */
async function fetchDocMarkdown(host, bookId, docSlug) {
  const url = `${host}/api/docs/${docSlug}?book_id=${bookId}&merge_dynamic_data=false&mode=markdown`;
  try {
    const resp = await fetch(url, { credentials: 'include' });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${resp.statusText}`);
    }
    const json = await resp.json();
    if (json.data && typeof json.data.sourcecode === 'string') {
      return {
        ok: true,
        title: json.data.title || '',
        markdown: json.data.sourcecode,
        createdAt: json.data.created_at,
        updatedAt: json.data.content_updated_at
      };
    }
    return { ok: false, error: '文档内容为空' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/** 获取文档原始 Lake/HTML 内容（完整 API 响应，用于 Lake 格式导出） */
async function fetchDocRaw(host, bookId, docSlug) {
  const url = `${host}/api/docs/${docSlug}?book_id=${bookId}&merge_dynamic_data=false`;
  try {
    const resp = await fetch(url, { credentials: 'include' });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${resp.statusText}`);
    }
    const json = await resp.json();
    return {
      ok: true,
      title: json.data ? json.data.title : '',
      body: json.data ? (json.data.content || json.data.body || json.data.body_html || json.data.body_asl || '') : '',
      raw: json
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/** 获取知识库的完整 TOC（通过 API） */
async function fetchBookToc(host, namespace) {
  const url = `${host}/api/v2/repos/${namespace}/toc`;
  try {
    const resp = await fetch(url, { credentials: 'include' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = await resp.json();
    return { ok: true, data: json.data || [] };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ========== 下载管理 ==========

/** 下载队列管理 */
class DownloadQueue {
  constructor(concurrency = 3) {
    this.concurrency = concurrency;
    this.running = 0;
    this.queue = [];
  }

  /** 添加任务，返回 Promise */
  enqueue(fn) {
    return new Promise((resolve, reject) => {
      this.queue.push({ fn, resolve, reject });
      this._next();
    });
  }

  _next() {
    while (this.running < this.concurrency && this.queue.length > 0) {
      const task = this.queue.shift();
      this.running++;
      task.fn()
        .then(task.resolve)
        .catch(task.reject)
        .finally(() => {
          this.running--;
          this._next();
        });
    }
  }

  get pending() { return this.queue.length; }
  get active() { return this.running; }
}

const downloadQueue = new DownloadQueue(3);

// ========== 消息路由 ==========

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handleMessage(msg, sender).then(sendResponse).catch(err => sendResponse({ ok: false, error: err.message }));
  return true; // 保持通道开启等待异步响应
});

async function handleMessage(msg, sender) {
  switch (msg.type) {
    // === 页面数据提取 ===
    case 'EXTRACT_PAGE_DATA': {
      const tabId = msg.tabId || (sender.tab ? sender.tab.id : null);
      if (!tabId) return { ok: false, error: '无法获取标签页 ID' };
      return await extractAppData(tabId);
    }

    // === 获取文档 Markdown ===
    case 'FETCH_DOC_MD': {
      const { host, bookId, docSlug } = msg;
      return await fetchDocMarkdown(host, bookId, docSlug);
    }

    // === 获取文档原始数据（Lake/HTML 导出用）===
    case 'FETCH_DOC_RAW': {
      const { host, bookId, docSlug } = msg;
      return await fetchDocRaw(host, bookId, docSlug);
    }

    // === 获取知识库 TOC API ===
    case 'FETCH_BOOK_TOC': {
      const { host, namespace } = msg;
      return await fetchBookToc(host, namespace);
    }

    // === 获取当前活动标签页 ===
    case 'GET_ACTIVE_TAB': {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs[0];
      if (!tab) return { ok: false, error: '找不到活动标签页' };
      return {
        ok: true,
        tabId: tab.id,
        url: tab.url,
        title: tab.title
      };
    }

    // === 批量下载文档 ===
    case 'BATCH_DOWNLOAD': {
      const { docs, host, bookId, basePath } = msg;
      return await batchDownloadDocs(docs, host, bookId, basePath);
    }

    // === 下载单个文件（Markdown 文本） ===
    case 'DOWNLOAD_TEXT': {
      const { filename, content } = msg;
      return await downloadTextFile(filename, content);
    }

    default:
      return { ok: false, error: `未知消息类型: ${msg.type}` };
  }
}

// ========== 下载实现 ==========

/** 批量下载文档 */
async function batchDownloadDocs(docs, host, bookId, basePath) {
  const results = [];
  let completed = 0;
  const total = docs.length;

  for (const doc of docs) {
    downloadQueue.enqueue(async () => {
      const result = await fetchDocMarkdown(host, bookId, doc.url);
      if (result.ok) {
        const filename = sanitizeFilename(doc.title) + '.md';
        const path = basePath ? `${basePath}/${filename}` : filename;
        await downloadAsDataUrl(path, result.markdown);
      }
      completed++;
      // 通知 sidepanel 进度
      chrome.runtime.sendMessage({
        type: 'DOWNLOAD_PROGRESS',
        completed,
        total,
        title: doc.title,
        ok: result.ok
      }).catch(() => {}); // sidepanel 可能未打开
      results.push({ ...doc, ok: result.ok, error: result.error });
    });
  }

  // 等待所有任务完成
  while (downloadQueue.active > 0 || downloadQueue.pending > 0) {
    await new Promise(r => setTimeout(r, 200));
  }

  return { ok: true, results };
}

/** 下载文本文件 */
async function downloadTextFile(filename, content) {
  return await downloadAsDataUrl(filename, content);
}

/** 将文本内容通过 Data URL 下载 */
async function downloadAsDataUrl(filename, text) {
  // 根据扩展名自动选择 MIME 类型
  const ext = (filename || '').split('.').pop().toLowerCase();
  const mimeMap = {
    'json': 'application/json',
    'lake': 'application/octet-stream',
    'html': 'text/html',
    'htm': 'text/html',
    'md': 'text/markdown',
    'txt': 'text/plain'
  };
  const mime = mimeMap[ext] || 'text/plain';
  const dataUrl = `data:${mime};charset=utf-8,` + encodeURIComponent(text);
  try {
    const downloadId = await chrome.downloads.download({
      url: dataUrl,
      filename: filename,
      saveAs: false
    });
    return { ok: true, downloadId };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/** 文件名安全处理 */
function sanitizeFilename(name) {
  return (name || 'untitled')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 120);
}

// ========== Side Panel 行为 ==========

// 设置点击扩展图标时打开侧边栏（MV3 默认行为，显式声明以兼容）
try {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
} catch (_) {}

// 备用：如果 setPanelBehavior 不可用，用 onClicked 兜底
if (chrome.action && chrome.action.onClicked) {
  chrome.action.onClicked.addListener((tab) => {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  });
}

// ========== 安装时的初始化 ==========
chrome.runtime.onInstalled.addListener(() => {
  console.log('语雀文档下载助手已安装 v1.0.0');
});

// 启动自检日志（在 Service Worker 控制台可见）
console.log('[语雀下载助手] Service Worker 已启动', {
  sidePanel: !!chrome.sidePanel,
  scripting: !!chrome.scripting,
  downloads: !!chrome.downloads
});
