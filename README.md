# 语雀文档下载助手 (Yuque Downloader)

免费开源的 Chrome 浏览器扩展，支持将语雀文档和知识库导出为 **Markdown** / **Lake (语雀原生格式)** / **HTML**。

无需注册、无需付费，直接使用浏览器中的语雀登录态即可。

## 功能

- 单篇文档导出 → Markdown / Lake / HTML
- 知识库批量导出 → 按原有目录结构保存
- 知识库树形目录浏览、搜索、全选
- 湖格式 (Lake) 导出，可重新导入语雀
- 可配置并发下载数
- 自动检测语雀网页登录状态

## 安装

1. 下载本仓库代码到本地
2. 打开 Chrome，地址栏输入 `chrome://extensions`
3. 开启右上角「**开发者模式**」
4. 点击「**加载已解压的扩展程序**」
5. 选择本项目的 `yuque-downloader` 文件夹
6. 扩展图标会出现在 Chrome 工具栏

## 使用

1. 在浏览器中登录 [语雀](https://www.yuque.com)
2. 打开任意语雀文档或知识库页面
3. 点击 Chrome 工具栏中的扩展图标，侧边栏会打开
4. 侧边栏会自动检测当前页面并填入链接
5. 点击「一键解析」
6. 单篇文档：选择导出格式，点击下载
7. 知识库：勾选需要导出的文档 → 点击批量导出

## 导出格式

| 格式 | 扩展名 | 说明 |
|------|--------|------|
| Markdown | `.md` | 纯文本 Markdown，可直接阅读编辑 |
| Lake | `.lake` | 语雀原生文档格式（JSON），可用于备份和重新导入语雀 |
| HTML | `.html` | 带样式的 HTML 页面，可在浏览器中直接查看 |

## 技术原理

- 通过 `chrome.scripting.executeScript` 注入页面的 MAIN world，读取 `window.appData` 获取文档/知识库元数据
- 调用语雀内部 API 获取文档内容（自动携带浏览器 Cookie，无需额外登录）
- 后台 Service Worker 代理所有网络请求，绕过 CORS 限制
- 使用 `chrome.downloads` API 保存文件，支持批量并发下载

## 文件结构

```
yuque-downloader/
├── manifest.json        # Chrome 扩展配置 (Manifest V3)
├── sidepanel.html       # 侧边栏界面
├── css/
│   └── sidepanel.css    # 样式
├── js/
│   ├── background.js    # Service Worker：消息路由、API 代理、下载管理
│   ├── content.js       # Content Script：页面类型检测
│   └── sidepanel.js     # 侧边栏交互逻辑
├── icons/               # 扩展图标
└── README.md
```

## 开发计划

- [x] 单篇文档导出 (MD / Lake / HTML)
- [x] 知识库批量导出
- [x] Lake 格式保留原生结构
- [x] 按知识库目录层级保存
- [ ] 图片和附件离线本地化
- [ ] 导出为 PDF / Word
- [ ] 支持语雀小记 (Notes)
- [ ] Chrome Web Store 上架

## 常见问题

**Q: 扩展显示 "Service Worker (无效)"？**
A: 这是 Chrome MV3 的正常行为——Service Worker 空闲超过 30 秒会自动休眠，显示"无效"不代表出错。打开语雀页面后点击扩展图标即会自动唤醒。

**Q: 解析失败或提示 "window.appData 不存在"？**
A: 请确认浏览器已登录语雀，且当前页面是语雀文档或知识库页面（非首页/列表页）。

**Q: 导出 Lake 的文件后缀是 .json？**
A: v1.0.1 已修复，重新加载扩展即可。Lake 文件后缀为 `.lake`。

## License

MIT
