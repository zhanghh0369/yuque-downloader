/**
 * content.js - 语雀文档下载助手 Content Script
 * 轻量级：仅在页面加载时通知 sidepanel，核心数据提取由 background 通过 executeScript 完成
 */
'use strict';

// 检测当前页面类型
function detectPageType() {
  const appData = typeof window.appData !== 'undefined' ? window.appData : null;
  if (!appData) return 'unknown';

  const cond = appData.matchCondition || {};
  if (cond.fileType === 'Doc' || (appData.doc && appData.doc._serializer === 'web.doc_detail')) {
    return 'doc';
  }
  if (cond.page === 'bookOverview') {
    return 'book';
  }
  return 'unknown';
}

// 获取页面标题
function getPageTitle() {
  const appData = typeof window.appData !== 'undefined' ? window.appData : null;
  if (appData && appData.doc && appData.doc.title) return appData.doc.title;
  if (appData && appData.book && appData.book.name) return appData.book.name;
  return document.title || '';
}

// 页面加载完成后通知
const pageInfo = {
  type: detectPageType(),
  title: getPageTitle(),
  url: location.href
};

// 存储到全局变量供 background 读取
window.__YQ_PAGE_INFO__ = pageInfo;

// 监听来自 sidepanel 的消息
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'GET_PAGE_INFO') {
    sendResponse(pageInfo);
  }
});
