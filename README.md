# ComfyUI-Mobile-QuickGen

一个专为手机竖屏触控设计的 **ComfyUI 原生极简快速生图界面插件**。无需额外端口、无需后端配置，装入 `custom_nodes` 后直接访问 ComfyUI 地址 + `/mobile` 即可使用。

## 核心功能 / Features

- **主界面全屏看图**：打开即大图展示区，支持左右滑动切换历史成品、实时显示生成进度与潜空间预览帧、点击全屏查看并保存原图。
- **底部大拇指按钮栏**：
  - **📋 粘贴生图**：一键读取剪贴板内容填入正面提示词并立即生图（iOS/Safari 受限时自动弹出极速粘贴框，一贴即画）；可保存多行**固定提示词**并在粘贴时加到正文前面，留空即可关闭。
  - **✨ 生图 / ⏹ 停止**：一键复抽或随时中断当前队列。
  - **✏️ 提示词（可折叠）**：支持编辑正面提示词，内嵌**可再折叠负面提示词**与（若已安装 `ComfyUI-Custom-Scripts`）双语标签补全。
  - **🎛️ LoRA / 参数（可折叠）**：支持多槽位 LoRA 开关、关键词搜索与强度滑块；常用画幅预设、Steps、CFG、Sampler、Scheduler、Batch、Seed 锁定；同时自动兼容 **分体模型（Anima / Flux / Qwen 等 UNET+CLIP+VAE）** 与 **普通 Checkpoint 整合包**。
- **配置自动记忆**：所有提示词、LoRA 组合与参数自动保存在浏览器本地。

## 安装方式 / Installation

### 方法一：命令行一键安装（推荐）
```bash
cd ComfyUI/custom_nodes
git clone https://github.com/wujimol/ComfyUI-Mobile-QuickGen.git
```
重启 ComfyUI 后，在浏览器打开：
`http://你的ComfyUI地址/mobile`（或点击原版界面右下角的 `📱 手机端` 悬浮按钮）。

### 方法二：通过 ComfyUI-Manager 安装
打开 `ComfyUI-Manager` → `Install via Git URL` → 粘贴：
`https://github.com/wujimol/ComfyUI-Mobile-QuickGen`
