# OrcaNote

Open a Jupyter notebook in an Orca SSH workspace, pick the project’s Python, and edit cells, run code, and inspect results in the same tab. The next time you open the file, **Run All** starts a fresh kernel with the interpreter you chose.

**English** · [简体中文](README.zh-CN.md) · [日本語](README.ja.md)

![Switching from Orca’s built-in notebook to OrcaNote’s group and variable tools in the same tab](docs/media/native-to-orcanote.gif)

*Open an `.ipynb` in the file explorer. If Orca opens the built-in notebook, click the pen-nib **Jupyter Notebook** button in the path bar. That’s OrcaNote’s name in the editor picker.*

## Install and run a cell

[Orca community directory](https://orca.dev/plugins/Axl-zhang/OrcaNote)

Install the latest release on the computer running Orca Desktop.

```sh
orca plugin install Axl-zhang/OrcaNote --json
```

The GitHub and community installs use `axl-zhang.jupyter-workbook`. If you already use the folder install (`local.jupyter-workbook`), keep only one copy enabled.

On first install, review the permissions and run the command Orca prints with `--approve`. The plugin requires Orca 1.4.291 or later and has been tested on Windows with Orca 1.4.301.

| Notebook | First kernel selection |
| --- | --- |
| A file in a paired SSH workspace | Open it from the existing workspace’s file explorer. Click **Select Kernel** and choose the project’s `venv/bin/python`, or use **Browse…** to find another Python on the remote host. Code runs in the notebook’s directory. The remote Python needs `ipykernel` and `jupyter_client`. |
| The local example | Open [sample.ipynb](sample.ipynb) and choose **Select Kernel → Start on this computer → Run All**. Orca needs Python 3 on PATH with `jupyter_client` installed. Choose a registered Python kernel with Matplotlib. The first code cell prints `17` and evaluates to `289`. The last code cell draws a line chart. |

Each SSH notebook remembers its own interpreter. A new file can reuse the last interpreter you chose manually in the same workspace on the same host. Install OrcaNote on the desktop and use the SSH connection you already have in Orca.

## Edit, run, and inspect

**Edit a cell.** Click code to open Monaco with line numbers and Python highlighting. Double-click Markdown to edit the text. Press `Esc` to return to the preview. **+ Code** and **+ Markdown** insert a cell after the selected one. Press `Ctrl+S` to save to the open file.

![Editing a sum and its square in Monaco and adding the cell to Group 1](docs/media/edit-cell.gif)

*When the cell joins **Group 1**, the **Execute Group 1** button in the top bar becomes available.*

**Follow a running cell.** `Ctrl+Enter` runs the current cell. `Shift+Enter` runs it and moves to the next one. During **Run All**, the button changes to **Interrupt**. **Go To** jumps to the running cell. A spinner in the gutter marks it as you scroll, and a timer below the code gives way to the final status and duration.

![Run All changes to Interrupt while a cell runs, then the kernel result and duration appear](docs/media/run-notebook.gif)

**Inspect live data.** Open **Jupyter Variables** to see names, types, shapes, and preview values. **View data** pages through rows and columns. Inspecting a variable leaves the cell execution count unchanged.

![Opening the weekly table from Jupyter Variables and paging to rows 17–20](docs/media/inspect-data.gif)

*The three clips above use the released editor in an isolated Edge session and a real local Python kernel.*

### Toolbar guide

| Where | What you can do |
| --- | --- |
| Notebook toolbar | **Execute Group 1 / 2** runs only the cells in that group, in document order. To rerun just the figures, for example, use **Add Group 1 / 2** on each plotting cell. Group members can be anywhere in the notebook. |
| Notebook toolbar | **Restart** asks for confirmation before restarting the kernel and clearing session variables. **Clear All Outputs** removes outputs, execution counts, and timings from the document. **… → Undo** restores them. |
| Cell toolbar | Run one cell, fold a long block, duplicate it, drag or move it up and down, or delete it. |
| Navigation and overflow | **Outline** jumps to Markdown headings. **Go To** can also jump to the most recent failed cell. On narrow windows, **…** holds the actions that no longer fit. |

## Orca’s built-in notebook and OrcaNote

| Task | Orca’s built-in notebook | OrcaNote |
| --- | --- | --- |
| Open a local notebook | Open it in the file explorer to read Markdown, edit code, and see saved plots. | Switch editors in the same tab for 10 px code, per-cell controls, and a searchable outline. |
| Pick a Python environment | The local picker suggests nearby environments and remembers each notebook’s choice. It can offer to install a missing `ipykernel`. | Browse Python interpreters on a paired SSH host. Choose one per file or reuse the workspace preference for new files. |
| Run an analysis | Run local cells or the whole notebook, interrupt, restart, or clear outputs. Read and edit notebooks in SSH worktrees. | Run a cell, the whole notebook, or a group in the remote Python. See elapsed time and jump to the running or failed cell. |
| Inspect results | Read plots, errors, and execution counts. A spinner marks a running cell, and the elapsed time appears when a local run finishes. | Watch a live timer under the code. Reopen a saved notebook to see durations recorded in its execution timestamps. Inspect even a DataFrame the notebook never printed. |

The built-in workflow is documented in [Orca’s notebook guide](https://orca.dev/docs/editing/viewers#jupyter-notebooks) and the [1.4.301 cell status implementation](https://github.com/stablyai/orca/blob/v1.4.301/src/renderer/src/components/editor/notebook/outputs/IpynbCellRun.tsx#L19-L25). The [kernel selection tests](tests/verify-native-kernel-ui.mjs) cover choosing an interpreter and reusing it when a notebook reopens.

## Further reading

For the built editor, see the [installable plugin](jupyter-notebook/). The [source](src/) and [regression tests](tests/) are included.

### Existing Jupyter Server

For a local notebook backed by a Jupyter Server, open **Select Kernel**, enter the server URL and its token in the separate fields, and click **Refresh Server Kernels**. Choose a kernelspec or an existing session, then click **Connect to server**. Use the kernel menu to disconnect. An existing server kernel you attached to keeps running.

Use the server’s HTTPS URL, or forward its loopback port over SSH. For example, if the server listens on port 8888, run the following and use `http://127.0.0.1:18888/` in Orca. Start Jupyter in the project directory if the code uses relative paths.

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:18888:127.0.0.1:8888 my-research-server
```

### Command line and development

Run one code cell by its notebook cell ID from the repository root. The command starts its own kernel, prints the outputs as JSON, then releases the kernel.

```sh
node run-cell.mjs sample.ipynb --cell sum --local
```

To run the cell on a Jupyter Server, use `--server URL` with an optional `--kernel NAME` and supply the token in the `JUPYTER_TOKEN` environment variable.

Run these commands to rebuild and check the plugin from source.

```sh
npm ci
npm run build
orca plugin validate ./jupyter-notebook --json
npm test
npm run test:kernel
node tests/verify-plugin-key.mjs
```
