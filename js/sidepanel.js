/**
 * sidepanel.js - 语雀文档下载助手侧边栏 UI 逻辑
 */
'use strict';

// ========== DOM 引用 ==========
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const urlInput = $('#urlInput');
const parseBtn = $('#parseBtn');
const fillCurrentBtn = $('#fillCurrentBtn');
const clearBtn = $('#clearBtn');
const statusEl = $('#status');
const resultEl = $('#result');
const resultBadge = $('#resultBadge');
const resultTitle = $('#resultTitle');
const resultDesc = $('#resultDesc');
const resultActions = $('#resultActions');
const bookPanel = $('#bookPanel');
const bookSummary = $('#bookSummary');
const bookTree = $('#bookTree');
const treeFilter = $('#treeFilter');
const progressBar = $('#progressBar');
const progressFill = $('#progressFill');
const yuqueStatus = $('#yuqueStatus');
const settingsBtn = $('#settingsBtn');
const settingsModal = $('#settingsModal');
const closeSettingsBtn = $('#closeSettingsBtn');
const saveSettingsBtn = $('#saveSettingsBtn');
const settingFolder = $('#settingFolder');
const settingConcurrency = $('#settingConcurrency');

// ========== 状态 ==========
let currentData = null;       // 解析结果
let selectedDocs = new Set(); // 选中的文档 uuid
let currentBook = null;       // 当前知识库信息
let currentHost = '';         // 当前 Yuque host

// ========== 工具函数 ==========

function showStatus(text, isError) {
  statusEl.textContent = text;
  statusEl.classList.remove('hidden', 'err');
  if (isError) statusEl.classList.add('err');
}

function hideStatus() { statusEl.classList.add('hidden'); }

function showProgress(current, total) {
  if (total === 0) { progressBar.classList.add('hidden'); return; }
  progressBar.classList.remove('hidden');
  progressFill.style.width = ((current / total) * 100) + '%';
  if (current >= total) setTimeout(() => progressBar.classList.add('hidden'), 1500);
}

function sanitizeFilename(name) {
  return (name || 'untitled').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().substring(0, 120);
}

// ========== 设置管理 ==========

async function loadSettings() {
  const data = await chrome.storage.local.get(['settings']);
  const s = data.settings || {};
  settingFolder.checked = s.byFolder !== false;
  settingConcurrency.value = s.concurrency || 3;
}

async function saveSettings() {
  await chrome.storage.local.set({
    settings: {
      byFolder: settingFolder.checked,
      concurrency: parseInt(settingConcurrency.value) || 3
    }
  });
  settingsModal.classList.add('hidden');
  showStatus('设置已保存');
  setTimeout(hideStatus, 2000);
}

settingsBtn.addEventListener('click', () => settingsModal.classList.remove('hidden'));
closeSettingsBtn.addEventListener('click', () => settingsModal.classList.add('hidden'));
saveSettingsBtn.addEventListener('click', saveSettings);
settingsModal.addEventListener('click', (e) => { if (e.target === settingsModal) settingsModal.classList.add('hidden'); });

// ========== 语雀登录状态检测 ==========

async function checkYuqueLogin() {
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'GET_ACTIVE_TAB' });
    if (!resp.ok || !resp.url) {
      yuqueStatus.textContent = '未检测到活动页面';
      yuqueStatus.className = 'header-status warn';
      return;
    }

    if (/yuque\.com/.test(resp.url)) {
      const data = await chrome.runtime.sendMessage({
        type: 'EXTRACT_PAGE_DATA',
        tabId: resp.tabId
      });
      if (data.me && data.me.login) {
        yuqueStatus.textContent = `已登录语雀：${data.me.name || data.me.login}`;
        yuqueStatus.className = 'header-status ok';
        // 自动填入当前页 URL
        if (data.type !== 'unknown') {
          urlInput.value = resp.url;
        }
      } else {
        yuqueStatus.textContent = '未登录语雀，请在浏览器中登录';
        yuqueStatus.className = 'header-status warn';
      }
    } else {
      yuqueStatus.textContent = '当前页不是语雀页面';
      yuqueStatus.className = 'header-status warn';
    }
  } catch (err) {
    yuqueStatus.textContent = '检测失败: ' + err.message;
    yuqueStatus.className = 'header-status warn';
  }
}

// ========== 按钮事件 ==========

fillCurrentBtn.addEventListener('click', async () => {
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'GET_ACTIVE_TAB' });
    if (resp.ok && resp.url) { urlInput.value = resp.url; }
  } catch (err) { showStatus('获取当前页链接失败: ' + err.message, true); }
});

clearBtn.addEventListener('click', () => {
  urlInput.value = '';
  resultEl.classList.add('hidden');
  currentData = null;
  selectedDocs.clear();
});

parseBtn.addEventListener('click', parseUrl);

// ========== URL 解析 ==========

async function parseUrl() {
  const url = urlInput.value.trim();
  if (!url) { showStatus('请输入语雀链接', true); return; }
  if (!/yuque\.com/.test(url)) { showStatus('请输入有效的语雀链接', true); return; }

  showStatus('正在解析…');
  resultEl.classList.add('hidden');
  bookPanel.classList.add('hidden');
  currentData = null;
  selectedDocs.clear();

  try {
    // 找到当前活动标签页
    const tabResp = await chrome.runtime.sendMessage({ type: 'GET_ACTIVE_TAB' });
    if (!tabResp.ok) { showStatus('无法获取当前页面', true); return; }

    // 从当前页面提取数据
    const data = await chrome.runtime.sendMessage({
      type: 'EXTRACT_PAGE_DATA',
      tabId: tabResp.tabId
    });

    if (data.type === 'no_data' || data.type === 'error') {
      showStatus(data.error || '无法解析，请确认已在浏览器中打开语雀页面', true);
      return;
    }

    currentData = data;
    hideStatus();
    renderResult(data);
  } catch (err) {
    showStatus('解析失败: ' + err.message, true);
  }
}

// ========== 渲染解析结果 ==========

function renderResult(data) {
  resultEl.classList.remove('hidden');

  if (data.type === 'doc') {
    // 单篇文档
    resultBadge.textContent = '文档';
    resultBadge.className = 'result-badge';
    resultTitle.textContent = data.doc ? data.doc.title : '未知文档';

    const info = data.doc || {};
    resultDesc.innerHTML = `格式：${info.format || 'lake'} | 文档 ID：${info.id || '-'}`;

    resultActions.innerHTML = `
      <button class="btn btn-accent" id="downloadMdBtn">下载 Markdown</button>
      <button class="btn btn-sub" id="downloadLakeBtn">下载 Lake (语雀原生)</button>
      <button class="btn btn-sub" id="downloadHtmlBtn">下载 HTML</button>
    `;

    document.getElementById('downloadMdBtn').addEventListener('click', () => downloadSingleDoc('md'));
    document.getElementById('downloadLakeBtn').addEventListener('click', () => downloadSingleDoc('lake'));
    document.getElementById('downloadHtmlBtn').addEventListener('click', () => downloadSingleDoc('html'));

  } else if (data.type === 'book') {
    // 知识库
    resultBadge.textContent = '知识库';
    resultBadge.className = 'result-badge book';
    resultTitle.textContent = data.book ? data.book.name : '未知知识库';

    const book = data.book || {};
    const count = book.toc ? book.toc.length : (book.itemsCount || 0);
    resultDesc.innerHTML = `文档数：${count} | Slug：${book.slug || '-'}`;

    // 单篇操作按钮
    resultActions.innerHTML = '';

    // 渲染目录树
    renderBookTree(book, data.spaceHost);
  } else {
    resultBadge.textContent = '未知';
    resultBadge.className = 'result-badge';
    resultTitle.textContent = '无法识别页面类型';
    resultDesc.textContent = '请打开语雀文档或知识库页面后重试';
    resultActions.innerHTML = '';
  }
}

// ========== 知识库目录树 ==========

function renderBookTree(book, host) {
  currentBook = book;
  currentHost = host;
  bookPanel.classList.remove('hidden');

  const toc = book.toc || [];
  const docCount = toc.filter(n => n.type === 'DOC').length;
  bookSummary.innerHTML = `共 <strong>${docCount}</strong> 篇文档`;

  // 将 flat TOC 转换为树形结构
  const tree = buildTree(toc);

  bookTree.innerHTML = '';
  let nodeIndex = 0;
  renderTreeNodes(tree, bookTree, 0, nodeIndex);

  // 工具栏事件
  document.getElementById('treeExpandBtn').addEventListener('click', () => {
    document.getElementById('treeExpandBtn').dataset.expanded =
      document.getElementById('treeExpandBtn').dataset.expanded === '1' ? '0' : '1';
    const expand = document.getElementById('treeExpandBtn').dataset.expanded === '1';
    document.getElementById('treeExpandBtn').textContent = expand ? '全部收起' : '全部展开';
    $$('.tree-children').forEach(el => el.classList.toggle('hidden', !expand));
  });

  document.getElementById('treeSelectBtn').addEventListener('click', () => {
    const selectAll = document.getElementById('treeSelectBtn').dataset.selectAll !== '1';
    document.getElementById('treeSelectBtn').dataset.selectAll = selectAll ? '1' : '0';
    document.getElementById('treeSelectBtn').textContent = selectAll ? '取消全选' : '全部选中';
    $$('.tree-cb[data-uuid]').forEach(cb => {
      cb.checked = selectAll;
      if (selectAll) selectedDocs.add(cb.dataset.uuid);
      else selectedDocs.delete(cb.dataset.uuid);
    });
    updateBatchButtons();
  });

  // 搜索过滤
  treeFilter.addEventListener('input', () => {
    const q = treeFilter.value.toLowerCase();
    $$('.tree-row[data-title]').forEach(row => {
      const title = (row.dataset.title || '').toLowerCase();
      row.style.display = q && !title.includes(q) ? 'none' : '';
      // 显示父级
      if (q && title.includes(q)) {
        let parent = row.closest('.tree-children');
        while (parent) {
          parent.classList.remove('hidden');
          parent = parent.parentElement.closest('.tree-children');
        }
      }
    });
  });

  // 批量导出按钮
  updateBatchButtons();
}

function buildTree(flatToc) {
  if (!Array.isArray(flatToc)) return [];
  // 如果 flatToc 已经是嵌套的（有 children），直接返回
  if (flatToc.length > 0 && flatToc[0].children !== undefined) return flatToc;

  // 否则按 UUID 指针构建树
  const map = new Map();
  const roots = [];

  for (const node of flatToc) {
    map.set(node.uuid, { ...node, children: [] });
  }

  for (const node of map.values()) {
    if (node.parent_uuid && map.has(node.parent_uuid)) {
      map.get(node.parent_uuid).children.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}

function renderTreeNodes(nodes, container, level) {
  for (const node of nodes) {
    const div = document.createElement('div');
    div.className = 'tree-node';

    const row = document.createElement('div');
    row.className = 'tree-row';
    row.dataset.title = node.title || '';
    row.style.paddingLeft = (level * 20) + 'px';

    // 展开/收起
    const hasChildren = node.children && node.children.length > 0;
    if (hasChildren) {
      const toggle = document.createElement('button');
      toggle.className = 'tree-toggle';
      toggle.textContent = '▾';
      toggle.addEventListener('click', () => {
        const childContainer = div.querySelector(':scope > .tree-children');
        if (childContainer) {
          const hidden = childContainer.classList.toggle('hidden');
          toggle.textContent = hidden ? '▸' : '▾';
        }
      });
      row.appendChild(toggle);
    } else {
      const spacer = document.createElement('span');
      spacer.className = 'tree-toggle-spacer';
      row.appendChild(spacer);
    }

    // 图标
    const icon = document.createElement('span');
    icon.className = 'tree-icon';
    if (node.type === 'TITLE') icon.textContent = '📁';
    else if (node.type === 'LINK') icon.textContent = '🔗';
    else icon.textContent = '📄';
    row.appendChild(icon);

    // 复选框（仅 DOC 类型）
    if (node.type === 'DOC') {
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'tree-cb';
      cb.dataset.uuid = node.uuid;
      cb.addEventListener('change', () => {
        if (cb.checked) selectedDocs.add(node.uuid);
        else selectedDocs.delete(node.uuid);
        updateBatchButtons();
      });
      row.appendChild(cb);
    } else {
      const spacer = document.createElement('span');
      spacer.style.width = '16px';
      row.appendChild(spacer);
    }

    // 标题
    const label = document.createElement('span');
    label.className = 'tree-label';
    label.textContent = node.title || '(无标题)';
    row.appendChild(label);

    // 类型标签
    if (node.type) {
      const typeEl = document.createElement('span');
      typeEl.className = 'tree-type';
      typeEl.textContent = node.type;
      row.appendChild(typeEl);
    }

    div.appendChild(row);

    // 子节点
    if (hasChildren) {
      const childContainer = document.createElement('div');
      childContainer.className = 'tree-children';
      renderTreeNodes(node.children, childContainer, level + 1);
      div.appendChild(childContainer);
    }

    container.appendChild(div);
  }
}

function updateBatchButtons() {
  const container = document.getElementById('batchActions');
  if (!container) return;

  const count = selectedDocs.size;
  container.innerHTML = count > 0
    ? `<button class="btn btn-accent" id="batchDownloadMdBtn">批量导出 Markdown (${count}篇)</button>
       <button class="btn btn-sub" id="batchDownloadLakeBtn">批量导出 Lake (${count}篇)</button>
       <button class="btn btn-sub" id="batchDownloadHtmlBtn">批量导出 HTML (${count}篇)</button>`
    : '';

  if (count > 0) {
    document.getElementById('batchDownloadMdBtn').addEventListener('click', () => batchDownload('md'));
    document.getElementById('batchDownloadLakeBtn').addEventListener('click', () => batchDownload('lake'));
    document.getElementById('batchDownloadHtmlBtn').addEventListener('click', () => batchDownload('html'));
  }
}

// ========== 单篇文档下载 ==========

async function downloadSingleDoc(format) {
  if (!currentData || currentData.type !== 'doc') return;

  const doc = currentData.doc;
  const host = extractHost(urlInput.value);
  const bookId = doc.bookId;

  showStatus(`正在获取文档内容 (${format})…`);

  if (format === 'md') {
    const resp = await chrome.runtime.sendMessage({
      type: 'FETCH_DOC_MD', host, bookId, docSlug: doc.slug
    });
    if (resp.ok) {
      const filename = sanitizeFilename(resp.title || doc.title) + '.md';
      await chrome.runtime.sendMessage({ type: 'DOWNLOAD_TEXT', filename, content: resp.markdown });
      showStatus(`已下载：${filename}`);
    } else {
      showStatus('下载失败: ' + (resp.error || '未知错误'), true);
    }
  } else if (format === 'lake') {
    await downloadAsLake(doc, host, bookId);
  } else if (format === 'html') {
    await downloadAsHtml(doc, host, bookId);
  }
}

// ========== Lake 格式下载 ==========

async function downloadAsLake(doc, host, bookId) {
  try {
    // 通过 background 代理获取文档完整数据（避免 CORS，自动携带 Cookie）
    const data = await chrome.runtime.sendMessage({
      type: 'FETCH_DOC_RAW', host, bookId, docSlug: doc.slug
    });
    if (!data.ok) throw new Error(data.error || '获取文档失败');

    // Lake 格式：直接保存语雀 API 返回的原始文档数据（data 对象）
    const lakeContent = JSON.stringify(data.raw, null, 2);
    const filename = sanitizeFilename(doc.title) + '.lake';
    await chrome.runtime.sendMessage({ type: 'DOWNLOAD_TEXT', filename, content: lakeContent });
    showStatus(`已下载 Lake: ${filename}`);
  } catch (err) {
    showStatus('Lake 下载失败: ' + err.message, true);
  }
}

// ========== HTML 格式下载 ==========

async function downloadAsHtml(doc, host, bookId) {
  try {
    const data = await chrome.runtime.sendMessage({
      type: 'FETCH_DOC_RAW', host, bookId, docSlug: doc.slug
    });
    if (!data.ok) throw new Error(data.error || '获取文档失败');

    const body = data.body || '';
    const title = data.title || doc.title;

    const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(title)}</title>
  <style>
    body { max-width: 800px; margin: 0 auto; padding: 20px; font-family: system-ui, sans-serif; line-height: 1.8; }
    img { max-width: 100%; }
    pre { background: #f5f5f5; padding: 12px; border-radius: 6px; overflow-x: auto; }
    code { background: #f0f0f0; padding: 2px 6px; border-radius: 3px; font-size: 0.9em; }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  ${typeof body === 'string' ? body : JSON.stringify(body)}
</body>
</html>`;

    const filename = sanitizeFilename(title) + '.html';
    await chrome.runtime.sendMessage({ type: 'DOWNLOAD_TEXT', filename, content: html });
    showStatus(`已下载 HTML: ${filename}`);
  } catch (err) {
    showStatus('HTML 下载失败: ' + err.message, true);
  }
}

function escapeHtml(str) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(str).replace(/[&<>"']/g, c => map[c]);
}

// ========== 批量下载 ==========

/** 根据 TOC 构建 parent map（uuid → parent node） */
function buildParentMap(toc) {
  const map = new Map();
  const allNodes = [];

  function walk(nodes, parent) {
    for (const node of nodes) {
      allNodes.push(node);
      if (parent) map.set(node.uuid, parent);
      if (node.children && node.children.length > 0) {
        walk(node.children, node);
      }
    }
  }
  walk(buildTree(toc), null);
  return { map, allNodes };
}

/** 获取文档在知识库中的完整路径 */
function getDocPath(docUuid, toc) {
  const { map } = buildParentMap(toc);
  const parts = [];
  let current = map.get(docUuid);
  while (current) {
    // 只把 TITLE 类型作为目录名（文件夹），DOC 本身不作为目录
    if (current.type === 'TITLE') {
      parts.unshift(sanitizeFilename(current.title));
    }
    current = map.get(current.uuid);
  }
  return parts;
}

async function batchDownload(format) {
  const book = currentBook;
  const host = currentHost;
  if (!book) { showStatus('请先解析知识库', true); return; }

  const toc = book.toc || [];
  // 递归收集所有 DOC 节点
  function collectDocs(nodes) {
    const result = [];
    for (const node of nodes) {
      if (node.type === 'DOC') result.push(node);
      if (node.children) result.push(...collectDocs(node.children));
    }
    return result;
  }
  const allDocs = buildTree(toc).length > 0 ? collectDocs(buildTree(toc)) : toc.filter(n => n.type === 'DOC');
  const selected = allDocs.filter(n => n.type === 'DOC' && selectedDocs.has(n.uuid));

  if (selected.length === 0) { showStatus('请先选择要下载的文档', true); return; }

  const bookId = book.id;
  const bookName = sanitizeFilename(book.name || 'knowledge_base');

  showStatus(`正在批量下载 ${selected.length} 篇文档…`);
  showProgress(0, selected.length);

  let completed = 0;
  for (const doc of selected) {
    try {
      // 构建目录结构：知识库名/父级目录/…/文档文件名
      const dirParts = getDocPath(doc.uuid, toc);
      const dirPath = [bookName, ...dirParts].join('/');
      const filename = dirPath + '/' + sanitizeFilename(doc.title);
      if (format === 'md') {
        const resp = await chrome.runtime.sendMessage({
          type: 'FETCH_DOC_MD', host, bookId, docSlug: doc.url
        });
        if (resp.ok) {
          await chrome.runtime.sendMessage({
            type: 'DOWNLOAD_TEXT',
            filename: filename + '.md',
            content: resp.markdown
          });
        }
      } else if (format === 'lake') {
        const data = await chrome.runtime.sendMessage({
          type: 'FETCH_DOC_RAW', host, bookId, docSlug: doc.url
        });
        if (data.ok) {
          await chrome.runtime.sendMessage({
            type: 'DOWNLOAD_TEXT',
            filename: filename + '.lake',
            content: JSON.stringify(data.raw, null, 2)
          });
        }
      } else if (format === 'html') {
        const data = await chrome.runtime.sendMessage({
          type: 'FETCH_DOC_RAW', host, bookId, docSlug: doc.url
        });
        if (data.ok) {
          const body = data.body || '';
          const title = data.title || doc.title;
          const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="UTF-8"><title>${escapeHtml(title)}</title>
<style>body{max-width:800px;margin:0 auto;padding:20px;font-family:system-ui,sans-serif;line-height:1.8}img{max-width:100%}pre{background:#f5f5f5;padding:12px;border-radius:6px;overflow-x:auto}code{background:#f0f0f0;padding:2px 6px;border-radius:3px;font-size:.9em}</style>
</head><body><h1>${escapeHtml(title)}</h1>${typeof body==='string'?body:JSON.stringify(body)}</body></html>`;
          await chrome.runtime.sendMessage({
            type: 'DOWNLOAD_TEXT',
            filename: filename + '.html',
            content: html
          });
        }
      }
    } catch (err) {
      console.error(`下载失败: ${doc.title}`, err);
    }
    completed++;
    showProgress(completed, selected.length);
    showStatus(`正在下载 (${completed}/${selected.length})…`);
  }

  showStatus(`批量下载完成：${completed}/${selected.length} 篇`);
  setTimeout(() => showProgress(0, 0), 2000);
}

// ========== URL 解析辅助 ==========

function extractHost(url) {
  try { return new URL(url).origin; }
  catch { return 'https://www.yuque.com'; }
}

// ========== 初始化 ==========

async function init() {
  await loadSettings();
  await checkYuqueLogin();

  // 监听来自 background 的进度消息
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'DOWNLOAD_PROGRESS') {
      showProgress(msg.completed, msg.total);
      showStatus(`已下载: ${msg.title}`);
    }
  });
}

// 监听 URL 输入框回车键
urlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') parseUrl();
});

init();
