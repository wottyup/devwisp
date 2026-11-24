# Windows 重启控制台保留

分类：修复 / PATCH。Ctrl+C 会取消 PowerShell 脚本管线，单加循环不能保证窗口保留。

1. 管理员控制台使用 NoExit，正常退出显示 R/Q 菜单。
2. 注册 Restart-DevWisp 命令，Ctrl+C 中断脚本时仍可从提示符重启。
3. 静态解析脚本，不中断当前服务，更新版本并本地提交。
