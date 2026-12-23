# PocketTavern — 开箱即用的第一性原理手机酒馆客户端

去 Termux、去 Node.js、去本地端口、去后台杀进程断连的现代轻量 SillyTavern 兼容客户端。

## 一键同时获得「免费 HTTPS PWA」+「Android 原生 APK」

项目已内置两套 GitHub Actions 自动化流水线：
- **免费 HTTPS PWA（[deploy-pwa.yml](.github/workflows/deploy-pwa.yml)）**：推送代码后自动构建并部署到 GitHub Pages（支持离线 Service Worker、手机「添加到主屏幕」、WebCrypto AES-256 加密同步）。
- **云端自动打 Android `.apk`（[build-android-apk.yml](.github/workflows/build-android-apk.yml)）**：本机无需装 Android Studio，推送后 3 分钟自动产出可安装的 `PocketTavern-android.apk`（内置 `CapacitorHttp`，支持所有非 CORS API 与 WebDAV）。

### 3 步发布到你的 GitHub（1 分钟完成）
1. 在 GitHub 新建一个空仓库（如 `pocket-tavern`），开启 **Settings → Pages → Source: GitHub Actions**；
2. 在本目录执行推送：
   ```bash
   git remote add origin https://github.com/<你的用户名>/pocket-tavern.git
   git push -u origin main
   ```
3. 打开仓库的 **Actions** 页签：
   - 等 **`Deploy HTTPS PWA`** 变绿，打开输出的 `https://<你的用户名>.github.io/pocket-tavern/` 即可在手机直接用（点浏览器菜单「添加到主屏幕」）；
   - 等 **`Build Android APK`** 变绿，点进去在最下方 **Artifacts** 下载 **`PocketTavern-android-apk`** 解压安装即可！

## 本地开发与测试

```bash
npm install
npm run test     # 运行核心引擎测试（本地存在 SillyTavern 卡/预设时自动加跑真卡回归）
npm run build    # 构建 @pocket-tavern/core + 移动端 PWA 生产包
npm run dev      # 本地与局域网实时调试
```
