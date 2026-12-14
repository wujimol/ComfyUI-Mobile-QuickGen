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

## MossRef v2 多图参考

安装 [MossRef v2 节点及适配器](https://github.com/Neon3579/MossRef) 和
[编辑权重](https://huggingface.co/chinoll/Moss-Image-Edit)。请遵守上游权重许可（Anime-TextRef v2 为 CC BY-NC 4.0）。
模型目录如下，安装后重启 ComfyUI。

    models/moss_ref/anime_textref_v2_bf16.safetensors
    models/moss_ref/Moss-Image-Edit/adapter_config.json
    models/moss_ref/Moss-Image-Edit/adapter_model.safetensors

选择普通 MOSS SFT，在顶栏点「参考」。可选当前图或一次上传 1～3 张 PNG、JPEG、WebP，点击缩略图替换。
参考文件保存在 ComfyUI 的 input/studio-mossref 目录，移除只会解除选择。刷新页面后需重新选择。

- 逐图指定可选仅身份、角色含服装、仅画风、仅服装、角色与画风。首张默认仅身份，第二张默认仅画风。最多两种用途，同类图片保持相邻，以面板显示的图号为准。
- 自动识别由提示词决定每张图的用途，可用 Picture 1、Picture 2、Picture 3 标注。手动模式自动补充指令，不改动编辑框正文。
- 推荐强度 0.85。单图最长边 768，多图 512。参考偏向作用于所有图片。参考模式沿用当前 SFT 的加速 LoRA、画风 LoRA、步数、CFG、采样器和调度器。参考面板底部与主界面的加速选择同步，切换参考开关不会更改采样设置。
- 可选原速或已安装的 SFT 加速方案。加速与参考叠加属于实验用法，CFG 为 1 时负面提示词通常不起作用。若还原度不理想，可切换原速并手动设为 35 步、CFG 3.5、Euler 和 sgm_uniform。
