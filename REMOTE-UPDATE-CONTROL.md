# YutuGs-Photo 远程升级与使用控制

此项目使用公开、可审计的 GitHub 配置，不包含隐藏后门或隐蔽远程控制。

## 发布新版（推送升级）

1. 在 `src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`package.json` 中同步提高版本号。
2. 合并代码到默认分支，并确认 Windows 构建工作流通过。
3. 创建并推送版本标签，例如 `v2.0.0-alpha.3`。
4. `.github/workflows/release.yml` 会自动构建 Windows NSIS 安装程序，并将 EXE 发布到 GitHub Release。
5. 已安装软件每分钟检查公开 Release 列表；发现更新后在“升级 / 使用权限”中显示版本提示和 Windows 安装包下载链接。用户确认下载并运行安装程序完成升级。

注意：当前实现是自动检查、提示和下载新版安装包，安装由用户确认；不是静默覆盖安装。若要启用 Tauri 原生签名自动更新，需要维护者生成 updater 密钥对，将私钥安全保存为 GitHub Actions Secret，并将公钥配置进 Tauri updater。不得把私钥提交到仓库。

## 远程暂停 / 恢复使用

编辑仓库根目录的 `app-control.json`：

暂停：
```json
{
  "enabled": false,
  "message": "软件维护中，请稍后再试。",
  "minimumVersion": "2.0.0-alpha.2",
  "updatedAt": "YYYY-MM-DD"
}
```

恢复：
```json
{
  "enabled": true,
  "message": "",
  "minimumVersion": "2.0.0-alpha.2",
  "updatedAt": "YYYY-MM-DD"
}
```

将变更提交并推送到 `rust-core-v2-foundation` 分支。联网运行的软件会在下一次轮询（最长约 60 秒）读取新状态。暂停时应用显示全屏停止使用提示；恢复后重新连接网络即可解除。

## 重要边界

- 远程暂停依赖网络和 GitHub Raw 配置服务；设备离线或服务不可达时采用“离线可用”策略，不会误锁用户本地文件。
- 该控制是公开且可审计的，仓库提交记录可查看每次变更；只有具备仓库写权限的维护者可以更改。
- 远程暂停不删除、不加密、不上传用户文件。
