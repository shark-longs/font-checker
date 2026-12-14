# 字检 · 本地字体比对与核查记录

公开源码运行：安装 Node.js 22+，执行 `npm start`，访问 http://127.0.0.1:4320。需要 Windows 的字体与绘图组件。`npm test` 运行自动测试。本仓库不含运行环境、历史图片、检测记录、Cookie 或 API 密钥。

当前尚未附带开源许可证；复用、修改或再分发前请取得权利人许可。


双击 **启动字检.cmd**。公开源码不附带 Node.js，请先安装 Node.js 22+。软件在 http://127.0.0.1:4320 运行，以 Edge 独立应用窗口打开；双击 **停止字检.cmd** 退出本地服务。关闭界面不会自动退出服务。

## 使用

1. 上传、拖入或粘贴 PNG / JPG / WEBP 截图，框选同一种字体的一行英文。建议约 10–30 个字母，保持水平、清晰、背景纯净。
2. 填写与框选区域完全一致的文字，保留大小写、空格和标点。接受 3–80 个 ASCII 字符，至少含 3 个字母；留空会尝试 Windows 本机 OCR。
3. 默认仅勾选“本机英文字体比对”，全程离线。程序用已安装字体重新渲染同一段文字，比对字形，提供家族、常规 / 粗体 / 斜体和相似度。部分样式可能由 Windows 合成，不证明存在对应的独立字体文件。
4. **未安装字体不在本机识别范围。** 最近似候选也可能错误。对未知商业字体，可下载框选图，在 WhatTheFont 或 Fontspring Matcherator 官网上传识别，再用“导入来源结果”保存排名。每个来源最多一票。
5. 选择视频、商业广告、印刷、网页嵌入、软件嵌入、字体再分发或个人学习场景，填写实际使用主体。
6. 在核查记录确认字体、字重和版本，保存官方许可或购买凭证、允许用途、被授权主体和授权期限。软件据此提示证据缺失、主体 / 用途不符、过期等问题。修改场景后点击“更新本次场景”重新核查。
7. 导出 HTML 报告（可打印成 PDF）或完整 JSON，留存原始来源、分数和人工依据。

## 接入范围

| 来源 | 已实现能力 | 边界 |
|---|---|---|
| 本机英文字体比对 | Windows 绘图组件逐一渲染已安装字体，与截图字形比对 | 默认来源；适合纯色背景、水平单行、准确文字；只覆盖已安装字体 |
| WhatFontIs | 按官方 API 2.2 文档实现适配器 | 需官方密钥及适用的接入许可，尚未完成真实密钥联调；无密钥不发请求 |
| WhatTheFont / MyFonts | 官网入口、下载框选图、人工导入 | **未自动接入** |
| Fontspring Matcherator | 官网入口、下载框选图、人工导入 | **未自动接入** |
| 求字体 / 搜字体 | 上传、拆字、检索、候选汇总 | 在其他来源中，默认关闭；网页变更、验证码、登录、额度会影响识别 |
| YuzuMarker | 原项目公开 Gradio 3 接口推理 | 默认关闭，仅作为 CJK 辅助，不是英文主模型 |
| 字由 / LikeFont | 网站状态检查、人工导入 | 未接入自动识别 |

WhatFontIs 密钥通过启动进程环境变量 WHATFONTIS_API_KEY 配置，不保存到检测记录、不传到浏览器。设置后重启软件，再主动勾选该来源；调用消耗账户额度。本版本根据官方文档验证了请求格式和解析，未使用真实密钥调用。个人 / 商业接入要求见提供商说明。

- [WhatFontIs API 文档](https://www.whatfontis.com/API-identify-fonts-from-image.html)
- [WhatTheFont 官方入口](https://www.myfonts.com/pages/whatthefont)
- [Fontspring Matcherator](https://www.fontspring.com/matcherator)

## 识别与授权

程序显示字体候选与授权风险线索，不能单凭截图认定侵权，也不联网验证购买凭证真实性。相似度不是正确概率；首选一致、未匹配或已有覆盖依据，均不构成侵权与否的法律结论。多个候选是备选身份，不代表截图同时使用了全部候选。

安装字体不等于任何用途均获授权。图像 / 视频输出、网页嵌入、应用嵌入与字体文件再分发应分别核对原始许可。

内置许可参考包含 Inter、Roboto、Open Sans、Montserrat、Source Sans 3，以及 Arial、Times New Roman、Georgia、Verdana 等常见 Windows 字体的官方说明；保留少量思源黑体 / 宋体参考。仅按明确名称匹配；命中只提供链接，不自动确认身份或授予许可。仍需核查实际文件版本、供应商 EULA 和用途限制。参考核对日期：2026-10-22。

- [Microsoft 字体使用 / 再分发 FAQ](https://learn.microsoft.com/en-us/typography/fonts/font-faq)
- [Inter 许可](https://github.com/rsms/inter/blob/master/LICENSE.txt)
- [Roboto 许可](https://github.com/google/fonts/blob/main/ofl/roboto/OFL.txt)
- [Open Sans 许可](https://github.com/google/fonts/blob/main/ofl/opensans/OFL.txt)
- [Montserrat 许可](https://github.com/google/fonts/blob/main/ofl/montserrat/OFL.txt)
- [Source Sans 3 许可](https://github.com/adobe-fonts/source-sans/blob/release/LICENSE.md)

## 数据与运行

记录、图片和日志位于软件 data 文件夹，未设置自动清理。默认本机比对不会上传截图；主动勾选网络来源后才发送框选图。可选 123RF / TinEye 图片检查默认关闭，启用后使用整图，不参与字体投票；无 TinEye 官方密钥时仅提供官网辅助操作。图片内容估计与来源线索不是字体许可。

程序仅监听 127.0.0.1，限制来源并校验写入令牌。FONTCHECK_PORT 可更换端口，FONTCHECK_DATA 可更换记录目录。源码运行需要 Node.js 22+、Windows PowerShell 与系统绘图组件，无 npm 运行依赖。

若已有本机 YuzuMarker Gradio 3 服务，可设置 YUZU_URL=http://127.0.0.1:7860 后重启并主动勾选。默认地址为公开 Hugging Face 服务。本软件以 [YuzuMarker.FontDetection](https://github.com/JeffersonQin/YuzuMarker.FontDetection) 为最初灵感，未分发其模型权重、训练代码或第三方字库。

## 验证

运行：node --test test.mjs rights.test.mjs english.test.mjs

测试用预设响应验证 API 结构，并在 Windows 实际生成 Arial、Georgia 粗体、深色背景 Consolas 斜体图，调用本机比对验证前三候选；不代表真实截图准确率。测试数据位于临时目录，不写入用户检测记录。界面没有虚构演示候选。

