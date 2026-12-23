<div align="center">

# DeepSeek 语音版

**打开就说话 · 一键切文字 · 纯黑极简 · 原生安卓 · 不到 130 KB**

不依赖 Google 语音服务 · 不收集数据 · API Key 只存本机 · 完全开源

[![GitHub stars](https://img.shields.io/github/stars/zyc2718/deepseek-api-?style=social)](https://github.com/zyc2718/deepseek-api-/stargazers)
[![Latest release](https://img.shields.io/github/v/release/zyc2718/deepseek-api-?color=4D6BFE)](https://github.com/zyc2718/deepseek-api-/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)
[![Android](https://img.shields.io/badge/Android-8.0%2B-3DDC84?logo=android&logoColor=white)](dist/DeepSeek-Voice-Lite-v1.1.4.apk)
[![APK](https://img.shields.io/badge/APK-133%20KB-4D6BFE)](dist/DeepSeek-Voice-Lite-v1.1.4.apk)
[![No telemetry](https://img.shields.io/badge/telemetry-none-success)](#隐私与安全)

[📥 **下载 APK**](dist/DeepSeek-Voice-Lite-v1.1.4.apk) · [🚀 快速开始](#快速开始) · [📸 界面截图](#界面) · [🛠 从源码构建](#从源码构建) · [⭐ **点个 Star**](https://github.com/zyc2718/deepseek-api-/stargazers)

<img src="docs/screenshots/home.png" width="310" alt="DeepSeek 语音版黑色极简首页">

</div>

> [!IMPORTANT]
> **这是非官方、独立开发的开源安卓客户端**，与 DeepSeek 官方没有关联，也不是官方 APK 的反编译或换皮版本。应用内已标注“非官方客户端”。你的 API 调用费用由自己的 DeepSeek 账户承担。

## 为什么值得一试

很多人想要的不是“又一个套壳聊天页”，而是一个**打开就能说话、界面足够安静**的手机 AI 客户端。

- 🎙️ **真正语音优先**：进入应用默认就是大按钮“按住说话”，没有示例问题、欢迎弹窗或推广卡片。
- 🧠 **不再依赖手机自带语音识别**：录音后直接调用 **DeepSeek 官方语音识别接口** `POST /v1/tools/asr`，复用同一个 DeepSeek API Key。没有 Google 语音服务的国产手机也能用；识别失败时会告诉你真实原因，而不是笼统的“未听清”。
- 🎨 **DeepSeek 风格的黑色极简界面**：小鲸鱼、蓝色 `#4D6BFE`、居中标题、浅蓝气泡、暗色抽屉与设置，整体更像一件安静的深色工具。
- ⌨️ **语音 / 文字无缝切换**：左下角键盘图标一键切到文字输入框，支持多行、自动增高、`Shift+Enter` 换行与回车发送。
- 💡 **深度思考 (R1)**：一键切换 `deepseek-reasoner`，可折叠的推理过程面板，不把思考内容污染到下一轮对话。
- 🌐 **联网搜索**：底部新增“联网搜索”开关。开启后使用 `deepseek-flash` + DeepSeek 官方 `deepseek_web_search` 服务端工具；关闭思考是联网搜索并附引用，开启思考则是深度思考搜索。回答会显示搜索状态、可点击的来源列表，并随本地历史保存。
- 🔐 **安全且无遥测**：API Key 经 Android Keystore AES-256-GCM 加密后才落盘，不回传 JavaScript；聊天记录只存在本机；没有后端、没有账号、没有统计 SDK。
- 🪶 **轻得离谱**：纯 Java + 系统 WebView，没有 `.so`，不限 CPU 架构，APK 只有 **约 133 KB**；构建也不依赖 Gradle。
- 📖 **完整源码与测试**：UI 回归、ASR 上传集成测试、Android 模拟器 E2E、模拟 API 服务全部在仓库里。

## v1.1.4 更新

- ⚡ **语音识别提速**：松手后的硬件缓冲排空从 180ms 降到 80ms；PCM 一就绪立即开始上传，不再等待可能很慢的 `AudioRecord.stop()/release()`；ASR 上传复用 HTTP keep-alive 连接，省去重复 TCP + TLS 握手。整体识别时间仍主要取决于上传网络与 DeepSeek ASR 服务端，客户端已去掉多余等待。
- 🧘 **输出时页面不再追底**：发送后只滚动一次到新回答的开始位置；流式输出越来越长、深度思考展开、联网搜索状态刷新以及回答完成时，视图都停在原位置，不再自动向下跳。需要看末尾时点右下角“回到底部”或手动上滑。用户主动滚动、切换会话等操作保持原样。
- 📳 **按住说话的触感**：改用原生 `Vibrator` 单次短震（14ms），关闭 WebView 自带触感，并合并 80ms 内的重复调用——**按下 1 下，松开 1 下**，按住移动/取消/切换搜索或深度思考都不再额外震动。新增普通权限 `VIBRATE`（无系统弹窗）。
- 其他界面、文字输入、联网搜索、DeepSeek ASR、历史、安全逻辑均不变。

## 界面

| 黑色极简首页 / 默认语音 | 文字输入模式 | 深度思考 + Markdown |
| --- | --- | --- |
| ![首页](docs/screenshots/home.png) | ![文字模式](docs/screenshots/text-mode.png) | ![深度思考](docs/screenshots/thinking.png) |

| 按住说话 / 上滑取消 | 暗色 API 设置 | 本地历史会话 |
| --- | --- | --- |
| ![按住说话](docs/screenshots/listening.png) | ![API 设置](docs/screenshots/settings.png) | ![历史会话](docs/screenshots/drawer.png) |

![联网搜索与引用来源](docs/screenshots/search.png)

## 下载

**最新版本：v1.1.4**（versionCode 6）

| 项目 | 值 |
| --- | --- |
| 安装包 | [`dist/DeepSeek-Voice-Lite-v1.1.4.apk`](dist/DeepSeek-Voice-Lite-v1.1.4.apk) |
| 大小 | 136,214 字节（约 133 KB） |
| SHA-256 | `FEBB5A6BB4063D05B7EFE321A0209A910C86A78728BD6BF93618E12DBE853C36` |
| 系统要求 | Android 8.0+（minSdk 26），targetSdk 35 |
| 签名 | APK Signature Scheme v2 + v3 |
| 包名 | `com.deepseekvoice.lite` |
| 权限 | `INTERNET`、`RECORD_AUDIO`（麦克风仅按住说话时使用）、`VIBRATE`（按住/松开各一次轻震动） |

也可以直接从 [GitHub Releases](https://github.com/zyc2718/deepseek-api-/releases/latest) 下载最新版 APK。本仓库 `dist/` 中的安装包与 Release 附件为同一文件。

把 APK 传到手机后点开，按系统提示允许“安装未知应用”。首次启动会请求麦克风权限，选择“仅在使用应用时允许”即可。如果你装过更早的版本且签名一致，可以直接覆盖安装；如果提示签名不一致，请先卸载旧版再装（本地自行构建的 APK 使用新生成的密钥，见“从源码构建”）。

> **需要自己的 DeepSeek API Key。** 在 [DeepSeek 开放平台](https://platform.deepseek.com/api_keys) 创建 Key，再在应用的 **API 设置** 里填写并测试连接。账号余额与调用费用由你的 DeepSeek 账户承担。

## 快速开始

1. **安装并打开应用**：默认停留在语音模式，首页只有鲸鱼、`deepseek` 字标和底部输入区。
2. **配置 API**：点左侧菜单 → **API 设置**（首页未配置时会显示“连接 DeepSeek API”小胶囊），粘贴 API Key。API 地址默认 `https://api.deepseek.com`，无需修改；点 **测试连接** 后再点 **保存设置**。
3. **按住说话**：按住底部大按钮 → 按钮变蓝显示“松开 发送”，上方浮层显示“正在聆听” → 说完松开 → “正在识别…” → 转写完成后自动作为用户消息发送。
   - 上滑超过阈值进入红色“松开 取消”，松开即放弃这条录音。
   - 识别结果为空时会提示“没有听清…”；API Key 无效、余额不足、网络错误等会给出对应原因。
4. **切文字**：点语音按钮左侧的键盘图标，文字框出现并自动获得焦点。点右侧蓝色发送按钮或按回车发送；`Shift+Enter` 换行。点左侧麦克风图标可切回语音。
5. **开启深度思考 (R1)**：点底部左侧的“深度思考 (R1)”胶囊。关闭时使用 `deepseek-chat`，开启后使用 `deepseek-reasoner`，回复上方会显示可展开的思考过程。
   - **联网搜索**：点旁边新增的“联网搜索”胶囊。开启后模型标签变为 `deepseek-flash`，深度思考保持开启时是深度思考搜索，关闭时是普通联网搜索；回答会显示搜索状态和来源列表，点击来源可打开浏览器。关闭联网搜索后恢复原来的模型。
6. **管理会话**：左侧抽屉按“今天 / 昨天 / 7 天内 / 更早”分组保存本机历史，可单条删除或清空全部。

> 按住与松开各只震动一次；按住期间滑动、切换按钮不会连续震动。

## 功能一览

- [x] 默认语音输入、按住说话、上滑取消、松开发送
- [x] 文字输入模式：多行、自适应高度、回车发送、`Shift+Enter` 换行
- [x] DeepSeek 官方 ASR：自动语种判断，不依赖系统 `SpeechRecognizer`
- [x] 流式回答（SSE）、Markdown 渲染、安全 HTML 清洗
- [x] 代码块一键复制、表格、列表、引用、行内代码
- [x] 深度思考 `deepseek-reasoner`，推理内容可折叠
- [x] 联网搜索：`deepseek-flash` + 服务端 `deepseek_web_search`（普通搜索 / 深度思考搜索）
- [x] 联网搜索状态（实时查询词）、来源引用列表（去重、安全 URL 过滤、可点击）、随本地历史保存
- [x] 停止生成并保留已收到内容；失败重试；重新生成
- [x] 复制回复、分享、赞 / 踩（只保存在本机）
- [x] 本地历史：切换、删除、清空；`Activity.onBackPressed` 正确关闭抽屉/弹窗
- [x] API Key 输入校验、掩码显示、测试连接
- [x] Android Keystore AES-256-GCM 加密保存 Key
- [x] 纯黑主题，状态栏/导航栏同步暗色；适配 320×640 小屏
- [x] 无广告、无统计、无登录、无云端账号
- [x] 离线内置 marked / DOMPurify / Nunito，不依赖 CDN
- [x] 完整测试：界面 14 项、ASR 上传集成 4 项、模拟器 E2E 5 组

## 语音识别：怎么工作

```
按住说话
  └─ AudioRecord 采集：单声道、16-bit PCM
       ├─ 默认 MIC @ 16 kHz
       ├─ 300ms 内无 PCM 帧时自动切换：MIC@44.1k / VOICE_RECOGNITION / DEFAULT / 48k
       └─ 松开后由采集线程继续排空硬件缓冲 80ms，PCM 就绪立即上传；AudioRecord.stop()/release() 在后台完成
  └─ 内存中封装 44 字节 RIFF/WAVE 头（按实际采样率写，不落盘）
  └─ multipart/form-data 的 `file` 字段（speech.wav）
       POST {ASR 地址}
       Authorization: Bearer <同一个 DeepSeek API Key>
  └─ JSON 响应：{"request_id":"…","text":"…","duration_ms":…}
  └─ text 自动作为用户消息发起流式对话
```

- 文档参考：[DeepSeek 语音识别指南](https://api-docs.deepseek.com/zh-cn/guides/asr/)。
- 接口为**整段音频上传 → 返回全文**，不支持流式转写，所以录音时不显示逐字文字；松开后短暂显示“正在识别…”，随后自动发送。
- ASR 地址推导：`https://api.deepseek.com` → `https://api.deepseek.com/v1/tools/asr`；如果填写的兼容地址已经以 `/v1` 结尾，则使用 `{你的地址}/tools/asr`。
- 音频限制：官方要求 ≤120 秒、≤8 MiB。本应用 115 秒自动停止；高采样率回退时 PCM 在 7.5 MB 封顶，WAV 头按实际采样率写入。
- **费用**：语音识别按音频时长计入 DeepSeek API 账单。官方文档当前刊例价 0.78 元/小时、限时 5 折 0.39 元/小时，以官方页面实际计费为准。不想产生 ASR 费用可以用文字模式。
- **自定义兼容网关**：必须同时支持 `/chat/completions` 与 `/v1/tools/asr`（multipart 的 `file` 字段）。只转发 Chat Completions 的第三方网关会使语音返回 404/400，界面会提示具体错误。

### 原生录音的兼容性

语音无法使用时，问题通常不在 DeepSeek ASR，而在 Android 的麦克风采集。v1.1.2 对录音层做了重写：

- 独立采集线程**独占** `AudioRecord` 的创建、读取、停止与释放，避免主线程停止正在读取的录音器；
- 改用 `READ_NON_BLOCKING`，不会因阻塞读取卡住或丢掉尾音；
- 300ms 内无数据时自动尝试 8 种音源 / 采样率组合，拿到数据后锁定该配置直到说完；
- 松手后 80ms 排空缓冲，最小有效音频 50ms；PCM 就绪后立即开始上传，不再等待慢速的 `AudioRecord.stop()` / `release()`；ASR 上传复用 HTTP keep-alive 连接，避免每次重新做 TCP/TLS 握手；
- 完全无 PCM 时不会上传空文件，会提示“没有录到声音，请检查麦克风是否被其他应用占用，或改用文字输入。”

> **诚实说明**：作者使用的无头 Android 模拟器不提供麦克风 PCM 帧，因此**没能在真实手机麦克风上验证最终转写效果**；UI 流程、ASR 上传代码与 Android 构建已分别验证（见 [验证与状态](#验证与状态)）。不同厂商 ROM 的麦克风采集仍可能有个体差异，欢迎在 Issues 中带上机型、ROM、Android 版本与提示文字反馈。

## 联网搜索

v1.1.3 新增。底部“深度思考”旁多了一个“联网搜索”胶囊开关（偏好会记忆），开启后请求切换为 **`deepseek-flash`**，并声明 DeepSeek 官方服务端工具：

```json
{"model":"deepseek-flash","tools":[{"type":"deepseek_web_search"}],"thinking":{"type":"disabled"}}
```

- **普通联网搜索**（深度思考关闭）：模型根据问题判断是否真要搜索，回答附来源引用；请求里 `thinking.type` 为 `disabled`。
- **深度思考搜索**（深度思考开启）：模型在多步推理中自主搜索、打开网页、查找内容；`thinking.type` 为 `enabled`，`“深度思考 (R1)”` 的 R1 角标会暂时隐藏，模型标签显示 `deepseek-flash`。关闭联网搜索即恢复 `deepseek-chat` / `deepseek-reasoner`。
- 客户端不执行任何搜索工具；搜索、抓取和引用聚合全部在 DeepSeek 服务端完成。官方文档：[联网工具 Web Tools](https://api-docs.deepseek.com/zh-cn/guides/web_tools/)。
- **界面表现**：搜索时回答上方实时显示“正在联网搜索：查询词…”；完成后显示“已联网搜索 · N 个来源”。回答下方生成“来源”列表，去重并过滤非 http(s) 链接，点击通过系统浏览器打开。来源随会话保存在本机历史中。
- **费用**：官方 Web Tools 文档称服务端搜索/抓取工具本身不计费，只按模型 Token 用量计费；以 DeepSeek 实际计费为准。
- **兼容性**：自定义 API 地址需要支持 `deepseek-flash` 模型与 `deepseek_web_search` 服务端工具；不支持时关闭“联网搜索”即可回到原有对话。
- **历史上下文**：应用仍只把纯文本回答作为历史回传（不含 `server_tool_calls` / `signature`）；之前的搜索页面不会还原为隐藏上下文，但来源列表保留，模型可再次搜索。

## 隐私与安全

- **Key 不回传 JavaScript**：JS 只能看到 `hasKey` 和类似 `sk-••••••••1234` 的掩码。原生层通过 Android Keystore 的 AES-256-GCM 密钥加密后，把密文和 IV 存入应用私有 `SharedPreferences`。Key 输入框为 password 类型，退出设置页即清空。
- **无后端、无遥测**：项目没有服务器、没有统计 SDK、没有广告 SDK。聊天内容只在你、手机和 DeepSeek API 之间流动。
- **录音只在内存中**：PCM 在内存里封装成 WAV 后直接上传，不写文件，不保留本地录音。
- **数据存储**：聊天记录存在本机 WebView `localStorage`（最多 60 个会话、每个保留 200 条）；只保留最近 40 条作为对话上下文。清理应用数据或卸载会丢失本地记录。
- **Release 加固**：`allowBackup=false`、`usesCleartextTraffic=false`、非 debuggable、关闭 WebView 调试；正式对话与 ASR 只走 HTTPS。
- **权限克制**：仅 `INTERNET` 和 `RECORD_AUDIO`。没有位置、通讯录、相册、通知等权限。
- 本项目使用 DeepSeek 名称、鲸鱼图形仅用于标识适配对象和界面风格，不代表官方认可；相关商标归其权利人所有。

## DeepSeek API 接入

| 用途 | 请求 |
| --- | --- |
| 测试连接 | `GET {API 地址}/models` |
| 流式对话 | `POST {API 地址}/chat/completions`，`stream: true` |
| 语音转写 | `POST {API 地址}/v1/tools/asr`，`multipart/form-data` 的 `file` 字段 |
| 联网搜索 | `POST {API 地址}/chat/completions`，`model: deepseek-flash`，`tools: [{"type":"deepseek_web_search"}]`，`thinking: {"type":"enabled" 或 "disabled"}` |

- 模型：`deepseek-chat`（默认）、`deepseek-reasoner`（深度思考）；开启联网搜索时使用 `deepseek-flash`（可同时开启思考，即深度思考搜索）。推理增量 `reasoning_content` 只在面板显示，不参与下一轮上下文。
- 联网搜索是官方服务端工具：客户端只声明 `deepseek_web_search`，搜索、抓页和引用聚合由 DeepSeek 完成。原生层解析 `server_tool_event` 与最终 `annotations`，通过 `chatSearch` 事件发给界面显示。
- 兼容地址：任何 DeepSeek API 兼容网关都可以用于聊天；语音还要求网关支持 ASR 路由。
- 流式 SSE 由原生 `HttpURLConnection` 解析，不使用 OkHttp/Retrofit 等依赖；UI 是离线 WebView。
- HTTP 错误有中文友好提示：400 / 401 / 402 / 403 / 404 / 408 / 413 / 422 / 429 / 5xx / 超时 / 无网络 / 证书错误。
- 长按录音 115 秒自动停止；取消或切后台会丢弃缓冲并断开上传。

## 架构

```
┌──────────────────────────── Android APK ────────────────────────────┐
│  MainActivity (single Activity)                                    │
│   ├─ dark system bars · IME insets · WebView · file/download glue   │
│   ├─ WebBridge (@JavascriptInterface)  ←→  web/app.js               │
│   ├─ SpeechController — AudioRecord → PCM → WAV                    │
│   ├─ AsrClient — multipart upload → /v1/tools/asr → transcript     │
│   ├─ ApiClient — /models, /chat/completions SSE                    │
│   ├─ SettingsRepository — validation, mask, endpoint, prefs         │
│   └─ SecureStore — Android Keystore AES-256-GCM                    │
│  assets/web: index.html · styles.css · app.js · marked · DOMPurify │
└────────────────────────────────────────────────────────────────────┘
        │ HTTPS (only when configured)
        ▼
  DeepSeek API: /chat/completions · /v1/tools/asr · /models
```

- **原生层**：Java 8 编译目标、API 35 编译、单 Activity；无 Gradle、无第三方 Android 依赖。
- **界面层**：原生 HTML/CSS/JS 单页应用，由系统 WebView 加载；marked + DOMPurify 负责 Markdown，Nunito 负责字标。
- **桥接**：WebBridge 暴露 `getBootstrap` / `startChat` / `cancelChat` / `speechStart` / `speechStop` / `speechCancel` / `saveSettings` / `startTest` / `requestMicPermission` / `copyText` / `shareText` / `openUrl` / `haptic` 等少量接口；事件只从原生发往 JS。
- **构建**：`aapt2` 编译资源 → `javac` → `d8` → `zipalign` → `apksigner`；APK 内没有 `.so`，不区分 ABI。
- 更详细的数据流、事件表、存储格式与测试方法见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

### 项目结构

```text
app/
  AndroidManifest.xml
  res/values|drawable|mipmap-anydpi-v26
  src/com/deepseekvoice/lite/
    MainActivity.java       单 Activity、暗色系统栏、IME、WebView、分享/下载
    WebBridge.java          唯一 @JavascriptInterface 桥
    SpeechController.java   AudioRecord 采集、音源/采样率回退、WAV 前处理
    AsrClient.java          纯 Java：WAV / multipart / ASR 上传与响应解析
    ApiClient.java          HttpURLConnection、SSE 对话、/models 测试
    SettingsRepository.java Key / API 地址校验、掩码、ASR 地址推导
    SecureStore.java        Android Keystore AES-GCM
    HttpErrors.java         共用友好错误文案
web/                        HTML / CSS / JS + 离线 marked、DOMPurify、Nunito
scripts/build-apk.ps1       无 Gradle 的 APK 构建脚本
tests/                      14 项界面回归、mock bridge/API、模拟器 E2E
tests/asr-client-test/      ASR 上传代码的 JVM 集成测试
docs/ARCHITECTURE.md        架构、协议、安全与测试说明
docs/screenshots/           暗色界面截图
licenses/                   第三方许可原文
dist/                       可直接安装的 APK
```

## 从源码构建

**环境要求**：Windows（PowerShell 5.1+ 或 PowerShell 7）、JDK 21（`JAVA_HOME`）、Android SDK Platform 35 与 Build-Tools 35.0.0。构建脚本使用原始 Android 工具链，不需要 Gradle 或 Maven。

```powershell
git clone https://github.com/zyc2718/deepseek-api-.git
cd deepseek-api-
$env:ANDROID_HOME = '你的 Android SDK 路径'
$env:JAVA_HOME   = '你的 JDK 路径'
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-apk.ps1
# 调试构建（debuggable + 允许 cleartext + WebView DevTools）：
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-apk.ps1 -DebugBuild
```

输出：

- `dist/DeepSeek-Voice-Lite-v1.1.4.apk`
- `dist/debug/DeepSeek-Voice-Lite-debug.apk`（`-DebugBuild`）
- 终端会打印字节数与 SHA-256。

**关于签名**：仓库**不包含**发布 APK 使用的签名密钥（`signing/` 已加入 `.gitignore`）。首次在本地构建时，脚本会用 `keytool` 自动生成一把本机开发密钥到 `signing/`，其签名与 `dist/` 里发布的 APK 不同，因此本地构建的包不能覆盖安装发布版，需要先卸载再装。这是正常现象；请勿把私钥或 `signing/` 目录提交到仓库。

如需固定使用自己的签名（长期升级同一安装），可在构建前设置 `DSW_KEYSTORE`、`DSW_KEYSTORE_PASSWORD`、`DSW_KEY_ALIAS`、`DSW_KEY_PASSWORD` 环境变量。脚本不会把这些值写入仓库或 APK 日志。

**版本号** 在 `scripts/build-apk.ps1` 顶部（`$versionCode = 6`、`$versionName = '1.1.4'`）。脚本输出 v2+v3 签名并通过 `apksigner verify` 自检。

### 运行测试

需要 Node.js 22+ 和本机 Chrome（或设置 `CHROME_PATH`）。

```bash
npm install
npm test                 # 14 项 UI 回归（无头 Chrome，390×844 手机视口）
```

`playwright-core` 从 npm 或本地 `.tools/webtest/node_modules` 解析；在 Windows 上默认使用 `C:\Program Files\Google\Chrome\Application\chrome.exe`。测试过程中的截图写入已忽略的 `artifacts/` 目录。

其他测试：

- **ASR 上传集成测试**：`tests/asr-client-test/com/deepseekvoice/lite/AsrClientIntegrationTest.java` 与 App 共用同一份 `AsrClient.java`，在 JVM 中向 `tests/mock-api-server.cjs` 发真实 HTTP 请求，验证 WAV/multipart/401/400/取消句柄。需要 `org.json:json:20240303` jar。
- **模拟器 E2E**：`tests/emulator.e2e.cjs` 通过 WebView DevTools 驱动 Debug APK；需要 Android 模拟器、`adb reverse tcp:8787 tcp:8787`、模拟 API 服务与 Debug 构建。脚本对无麦克风帧的模拟器有降级断言。
- **Mock API**：`node tests/mock-api-server.cjs` 启动 `http://127.0.0.1:8787`，同时支持 `/models`、`/chat/completions`（SSE）与 `/v1/tools/asr`；ASR mock 会校验 WAV 的 16-bit PCM 格式、声道、采样率与时长的合理性。它永远不会被打包进 APK。

## 验证与状态

<details>
<summary><b>展开查看验证详情与诚实说明</b></summary>

- **UI 回归**：v1.1.4 的 14 项无头 Chrome 测试全部通过，包括原有的默认语音模式、文字编辑/发送、无 Key 提示、按住与上滑取消、权限、具体错误提示、深度思考/Markdown、停止、API 错误重试、历史、320px 小屏、按下/松开各一次震动、联网搜索测试，以及新增的“流式输出不自动下滚”测试：长回答发送后停在回答开始位置，输出持续增长与完成时都不自动追到底部，仅在用户主动滚动或点击按钮时才回到底部。
- **ASR 上传**：4 项 JVM 集成断言通过：2 秒 16kHz WAV multipart 上传 → 文本 + duration；401 → 友好 Key 提示；400 → 友好请求错误；取消句柄不发起请求。v1.1.2 仅扩展了采样率回退，`AsrClient` 未改。
- **Android 15 模拟器 E2E**：5 组通过（API 测试/Keystore 加密保存、真实触摸按住说话 UI、文字输入真实流式回复、历史抽屉 + 硬件返回键、暗色首页）。模拟器为 AOSP x86_64，无 Google 服务。
- **尚未验证的部分**：该无头模拟器的麦克风接口不返回任何 PCM 帧（尝试了 `winaudio`、host microphone 与多种音源），因此真机上的完整“说话 → 转写 → 回复”仍需实际设备确认。v1.1.2 的采集重写已编译进 APK 并通过签名校验，但作者没有可用真机做最终声学验证。
- **联网搜索**：`ApiClient` 已按官方 [Web Tools 文档](https://api-docs.deepseek.com/zh-cn/guides/web_tools/)实现 Chat Completions 请求格式（`deepseek-flash` + `tools:[{"type":"deepseek_web_search"}]` + `thinking.type`），并解析 `server_tool_event`/`annotations`；已编译进 Release 并通过签名校验。当前环境没有可用的用户 DeepSeek API Key，因此**未对真实线上搜索发起通话级实测**；请求与事件映射按官方文档实现，并有 UI 协议级测试覆盖。
- **发布包**：Release APK 136,214 字节，versionCode 6 / versionName 1.1.4，minSdk 26 / targetSdk 35 / 非 debuggable，v2+v3 签名有效；`aapt2` 确认权限为 `INTERNET`、`RECORD_AUDIO`、`VIBRATE`；`apksigner verify` 确认 v2+v3 签名有效。
- **v1.1.4 修复的验证**：ASR 客户端 4 项宿主集成测试继续通过（复用连接后上传、401、400、取消均正常）；14 项界面测试通过。语音总延迟中，本应用控制的松手后排空等待已从约 180ms 降到约 80ms，并让上传与原生停止/释放并行、复用 ASR 连接；DeepSeek 服务端识别耗时和网络往返无法由客户端消除。震动现由原生 `Vibrator` 单次短震完成（14ms，80ms 内重复调用合并），并关闭 WebView 自带触感；仍为按下 1 次、松开 1 次。
- **测试脚本不是装饰**：`tests/` 中的 UI 测试、mock bridge、mock API、CDP 客户端和模拟器脚本都可以在仓库中复现实验。

如果你在真机上遇到语音不可用：请附上手机型号、ROM/Android 版本、应用版本号、出现的精确提示文字，以及（如果可能）`adb logcat -s DeepSeekVoice` 的日志。这是目前最有价值的贡献。

</details>

## 已知限制

- **真机麦克风兼容性仍在持续验证**：模拟器和部分厂商 ROM 可能不提供 PCM 帧；这时应用会明确提示“没有录到声音”，并引导改用文字输入，不会假装识别成功。
- **ASR 收费**：DeepSeek 语音识别按音频时长计费；文字对话按 token 计费。本应用不提供任何免费额度。
- **自定义网关**必须同时支持聊天与 ASR 接口；只支持 Chat Completions 的网关无法使用语音。
- 输入模式：每次启动默认语音；同一次进程内切到文字后会保持，新建对话不重置模式。应用不保存“上次模式”。
- 联网搜索依赖官方 `deepseek-flash` 模型与 `deepseek_web_search` 工具；自定义兼容网关必须支持二者，否则请关闭搜索开关。
- 多轮历史只回传纯文本，不回传 `server_tool_calls` / `signature`；之前搜索到的页面不会作为隐藏上下文还原，但回答正文与来源列表会保留，模型仍可再次搜索。
- 不是官方 App 完整功能集：没有文件/图片上传、语音通话、朗读、云同步或主题切换。
- 本地历史上限：60 个会话、每个 200 条；只向 API 发送最近 40 条上下文；赞/踩只记在本机。
- 界面文案为中文；ASR 本身支持自动语种识别。

## 路线图 / 想做的事

- [ ] 真机语音采集兼容性矩阵（HyperOS / ColorOS / OriginOS / HarmonyOS / One UI …）与更多反馈修复
- [ ] 更细的录音诊断信息（可一键复制的日志）与麦克风自检
- [ ] 界面语言切换 / English UI
- [ ] 朗读回复（TTS）
- [ ] 联网搜索的来源卡片、更多引用样式与多轮搜索上下文优化
- [ ] 可选的浅色主题
- [ ] GitHub Actions 自动构建与发布
- [ ] 更好的无障碍标签与键盘导航

有想做的功能可以开 Issue 讨论；也欢迎直接 PR。

## 参与贡献

欢迎任何形式的贡献：bug 报告、真机兼容性反馈、文档、翻译、设计建议和代码。

- 提交 Issue 前，请先搜索是否已有相同问题；语音问题请按上面的清单带上设备和提示文字。
- 提交 PR 前请自己跑一次 `npm test`，并在真机可用时说明测试机型与结果。
- 不要提交 API Key、真实聊天记录、`signing/` 私钥、`.tools/` 缓存或 `artifacts/` 产物。
- 代码风格保持简单：原生 Java 8 风格、Web 端零构建步骤、无新依赖优先。
- 详细指南见 [CONTRIBUTING.md](CONTRIBUTING.md)。更新记录见 [CHANGELOG.md](CHANGELOG.md)。

## ⭐ 支持这个项目

如果这个黑色极简的语音客户端让你觉得“终于有人这么做”，可以：

1. **点一个 Star** —— 这是让更多需要它的人看到的最简单方式：[⭐ Star this repo](https://github.com/zyc2718/deepseek-api-/stargazers)
2. 分享给正在用 DeepSeek API 的朋友，或在 Issues 里留下你的真机兼容性结果。
3. 提一个具体的改进建议或 PR。

每颗 Star 都会让这个项目更有动力继续打磨真机语音兼容性。

## 免责声明与许可

- 本项目是**非官方**的独立开源客户端，与 DeepSeek 官方无关联，也未获得官方背书。`DeepSeek` 名称、鲸鱼图形及相关商标归其权利人所有；图形路径来自 Simple Icons（CC0-1.0），但商标权不随图形许可转移。
- 本项目代码以 [MIT License](LICENSE) 开源。第三方组件许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与 `licenses/`：
  - [marked](https://github.com/markedjs/marked) 18.4.2（MIT）—— Markdown 解析
  - [DOMPurify](https://github.com/cure53/DOMPurify) 3.5.2（MPL-2.0 OR Apache-2.0，本项目按 Apache-2.0 使用）—— HTML 清洗
  - [Nunito](https://fonts.google.com/specimen/Nunito) 800 Latin 子集（SIL OFL 1.1）—— 字标
- 使用本项目调用 DeepSeek API 时，请同时遵守 DeepSeek 的服务条款与计费规则。

## English

**DeepSeek Voice (unofficial)** is a tiny, open-source Android client for the DeepSeek API with a black minimal UI.

- **Voice-first**: hold the big button to speak; slide up to cancel; release to upload the recording to DeepSeek's official ASR endpoint (`POST /v1/tools/asr`) and auto-send the transcript.
- **Text when you want it**: tap the keyboard icon to switch to a multi-line text composer; Enter sends, Shift+Enter inserts a newline.
- **DeepThink**: toggle `deepseek-reasoner` with a collapsible reasoning panel; streaming Markdown answers.
- **Private & secure**: your API key is encrypted with Android Keystore AES-256-GCM and never exposed to JavaScript; no analytics, no ads, no backend.
- **Tiny**: pure Java + system WebView, no native libs, ~133 KB APK (Android 8+). Build without Gradle.
- **Bring your own key**: DeepSeek API usage (chat tokens and ASR audio duration) is billed to your account.

[Download the APK](dist/DeepSeek-Voice-Lite-v1.1.4.apk) · [Architecture notes](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) · [中文说明](README.md)

> **Status note:** UI, ASR upload code and Android builds are tested; real-device microphone capture is still being validated across OEM ROMs (our headless emulator provides no PCM frames). Bug reports with phone model, ROM version and the exact toast message are very welcome. If this project helps you, please consider leaving a ⭐!

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=zyc2718/deepseek-api-&type=Date)](https://star-history.com/#zyc2718/deepseek-api-&Date)

<div align="center">

**Made with ❤️ for people who just want to talk to DeepSeek.**

[⭐ Star](https://github.com/zyc2718/deepseek-api-/stargazers) · [🐛 Issues](https://github.com/zyc2718/deepseek-api-/issues) · [🍴 Fork](https://github.com/zyc2718/deepseek-api-/forks)

</div>
