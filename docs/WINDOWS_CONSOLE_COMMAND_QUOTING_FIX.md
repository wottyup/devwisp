# Windows 控制器命令转义修复

分类：修复 / PATCH。Python 将包含引号的 cmd /c 参数再次按普通程序参数转义，cmd 收到反斜杠引号，无法运行 pnpm。

1. 通过环境变量传递已解析的 pnpm 路径，使用原始 cmd 命令行，避免 list2cmdline 对 shell 命令重复转义。
2. Q 退出后通知 PowerShell 关闭窗口，错误退出仍保留诊断提示。
3. 实际验证 pnpm 版本命令与语法，更新补丁版本并本地提交。
