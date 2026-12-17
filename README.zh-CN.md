# OrcaNote

在 Orca 的 SSH 工作区打开一个 Jupyter Notebook，选中项目的 Python，然后在同一个标签里改代码、跑单元、看图表。下次打开这份文件，直接点 **Run All** 就能用上次的解释器开一个新内核。

[English](README.md) · **简体中文** · [日本語](README.ja.md)

![在 Orca 的同一个文件标签里，从内置 Notebook 切换到带有分组执行和变量工具栏的 OrcaNote](docs/media/native-to-orcanote.gif)

*在文件树打开 `.ipynb`。如果先看到内置「笔记本」，点路径栏的钢笔尖 **Jupyter Notebook**。这是 OrcaNote 安装后在 Orca 里显示的名称。*

## 安装并跑通第一个单元

[Orca 社区插件市场](https://orca.dev/plugins/Axl-zhang/OrcaNote)

在运行 Orca 桌面端的电脑上执行以下命令，安装最新发布版。

```sh
orca plugin install Axl-zhang/OrcaNote --json
```

GitHub 和社区市场安装的插件 ID 为 `axl-zhang.jupyter-workbook`。如果已经从目录安装过 `local.jupyter-workbook`，请只启用其中一个版本。

首次安装时，核对权限，再执行 Orca 返回的带 `--approve` 的命令。插件要求 Orca 1.4.291 或更高版本，已在 Windows Orca 1.4.301 验证。

| 要运行的 Notebook | 第一次选内核 |
| --- | --- |
| 配对 SSH 工作区中的文件 | 在现有工作区文件树打开文件，点 **Select Kernel** → 选项目的 `venv/bin/python`。解释器在别处时，点 **Browse…** 浏览远端目录。代码在远端 Notebook 所在目录执行；远端 Python 需有 `ipykernel` 和 `jupyter_client`。 |
| 仓库自带的本机样例 | 打开 [sample.ipynb](sample.ipynb)，点 **Select Kernel → Start on this computer → Run All**。本机 PATH 上的 Python 3 需安装 `jupyter_client`，选用的已注册 Python 内核需有 Matplotlib。首个代码单元打印 `17`，表达式结果为 `289`；最后一个代码单元画出折线图。 |

SSH 文件会优先使用为它选过的解释器。同一主机、同一工作区的新文件也可沿用最近手动选择的解释器。这个流程只需在桌面端安装插件，使用已连接的 Orca SSH 工作区即可。

## 编辑、执行与查看数据

**编辑一个单元。** 点代码进入带行号和 Python 高亮的 Monaco 编辑器；双击 Markdown 修改正文。按 `Esc` 返回预览。在选中的单元后用 **+ Code** 或 **+ Markdown** 插入下一格，按 `Ctrl+S` 把修改保存到当前文件。

![在 Monaco 中计算总和与平方，用 Add Group 1 把该单元加入第一组](docs/media/edit-cell.gif)

*图中给计算单元加入 **Group 1** 后，顶栏的 **Execute Group 1** 随即亮起。*

**看清哪一格正在跑。** `Ctrl+Enter` 只跑当前格，`Shift+Enter` 执行后移到下一格。整本运行时，**Run All** 会变成 **Interrupt**；点 **Go To** 可跳到正在运行的格。左边距的转圈能在长代码中标出当前格，代码下方显示计时，结束后可见状态和耗时。

![运行 Notebook 时，工具栏切换为 Interrupt，单元计时并显示内核返回的结果](docs/media/run-notebook.gif)

**检查内核里的数据。** 点 **Jupyter Variables** 看变量名、类型、形状和预览；点 **View data** 查看表格的行和列。查看变量不会增加单元执行计数。

![从 Jupyter Variables 打开 weekly 表，翻到第 17 至 20 行](docs/media/inspect-data.gif)

*这三段动图在隔离的 Edge 会话中录制，使用发布版编辑器和真实的本机 Python 内核。*

### 工具栏速查

| 位置 | 操作 |
| --- | --- |
| Notebook 顶栏 | **Execute Group 1 / 2** 按文档顺序只运行组内代码，适合单独重画几张图。先在单元工具栏点 **Add Group 1 / 2**，也可把不相邻的格放在同一组。 |
| Notebook 顶栏 | **Restart** 经确认后重启内核、清空会话变量。**Clear All Outputs** 清除文档里的输出、计数和耗时，点 **… → Undo** 可恢复这次清除。 |
| 单元工具栏 | 用运行按钮执行一格，用折叠按钮收起长代码。还可以复制、拖动、上下移动或删除选中的格。 |
| 大纲与更多操作 | **Outline** 按 Markdown 标题定位。**Go To** 还可以跳到最近出错的格。窗口变窄时，收起的操作可在 **…** 中找到。 |

## 和 Orca 内置 Notebook 怎么选

| 使用场景 | Orca 内置 Notebook | OrcaNote |
| --- | --- | --- |
| 打开本机笔记 | 在文件树打开即可阅读 Markdown、修改代码、查看已保存的图表。 | 在同一标签切换编辑器，用 10 px 代码字体、单元工具栏和可搜索的大纲处理长笔记。 |
| 为 Python 选环境 | 本机选择器会推荐附近的环境，记住每份 Notebook 的选择；缺少 `ipykernel` 时可提示安装。 | 在已配对的 SSH 工作区也能浏览解释器。每份文件可单独选择，新文件可沿用工作区的选择。 |
| 运行分析 | 支持本机单格执行、Run All、中断、重启和清空输出；SSH 文件可阅读、编辑。 | 在选中的远端 Python 运行当前格、整本或指定组。代码下方显示耗时，可一键跳到运行中或出错的格。 |
| 检查结果 | 显示图表、错误和执行计数。运行中的单元有转圈，本机运行结束后可见耗时。 | 在代码下方实时计时；保存重开后可从执行时间戳恢复耗时。也可翻看未打印的 DataFrame。 |

原生能力参照 [Orca 官方 Notebook 文档](https://orca.dev/docs/editing/viewers#jupyter-notebooks) 和 [1.4.301 单元运行状态实现](https://github.com/stablyai/orca/blob/v1.4.301/src/renderer/src/components/editor/notebook/outputs/IpynbCellRun.tsx#L19-L25)。解释器选择和重开文件后复用解释器的行为见[内核选择回归测试](tests/verify-native-kernel-ui.mjs)。

## 进阶用法

已有 Jupyter Server 的连接方法、单格命令行和构建步骤见[英文 README 的进阶用法](README.md#further-reading)。仓库也提供[可安装的插件](jupyter-notebook/)、[源码](src/)和[回归测试](tests/)。
