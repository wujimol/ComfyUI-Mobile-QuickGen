# ComfyUI-Mobile-QuickGen

一个专为手机竖屏触控设计的 **ComfyUI 原生极简快速生图界面插件**。无需额外端口、无需后端配置，装入 `custom_nodes` 后直接访问 ComfyUI 地址 + `/mobile` 即可使用。

## 在手机上编辑提示词

- **正文**用来描述本次画面。选中常用词后点「固定选中」，它会移到前缀。没有选中文本时，「固定整段」会移动整个正文。点提示条上的「撤销」可恢复。
- **固定词**可以分别设置前缀和后缀，两者在每次生图时合并到正文前后。点开关可临时暂停，内容仍会保留。底栏「提示词」旁的绿点表示固定词正在生效。旧版的固定提示词会自动转为前缀。
- **存为组合**可为一组前后缀命名。轻点已保存的组合即可套用，当前正文不变。
- **预览**显示合并后送给文本编码器的内容，支持复制正面提示词。写在提示词中的 `<lora:名称:强度>` 会单独解析，预览中列出匹配结果。
- **粘贴到正文**只填入文字，**粘贴生图**会立即提交。两者共用「替换 / 追加」选项。浏览器拒绝剪贴板权限时，可在弹出的输入框内长按粘贴。
- **生图**使用当前正文及已开启的固定词。生成中可点「停止」。轻扫切换历史图片，点图全屏查看或保存。

## 模型与设置

在「LoRA/参数」中选择模型、调整 LoRA 强度和采样参数。已安装对应组件时，访问 `/mobile?preset=moss8` 可直接进入 MOSS Base 8 步预设。普通入口和 MOSS 预设的正文、固定词、组合与参数分别保存。

设置保存在当前浏览器和当前站点。更换设备、浏览器或临时域名后不会自动同步。安装 `ComfyUI-Custom-Scripts` 可使用标签补全。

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

## MOSS SFT 角色参考

安装 [CharRef v2](https://huggingface.co/pleiades7/moss-image-edit-charref-v2) 的
`custom_nodes/moss_image_charref` 及 `models/loras/moss_image_edit_charref_v2.safetensors`，
需要带 `TextEncodeMOSSImageEdit` 的 ComfyUI。重启后选择 SFT，点击顶栏的「参考」，上传单人图或选用当前图。参考图片保存在 ComfyUI 的 `input/studio-charref` 目录。移除只解除当前选择，刷新页面后需重新选择。

- 极速使用 SFT Turbo，8 步，CFG 1。标准与加强使用普通 SFT，50 步，CFG 3。加强使用 2.5 参考引导。
- 画风、画幅、批量和种子沿用画室设置。参考模式临时跳过外置加速 LoRA，负面词留空，关闭后恢复。
- 推荐作者提供的 `moss_image_sft_turbo_int8_convrot.safetensors`、`qwen3.5_9b_int8_convrot.safetensors` 和 `flux2-vae.safetensors`。可用模式取决于实际安装的底模和节点。
