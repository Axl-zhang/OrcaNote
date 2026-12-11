import * as monaco from "monaco-editor/esm/vs/editor/editor.api";
import {
  conf,
  language,
} from "monaco-editor/esm/vs/basic-languages/python/python";
import {
  pythonTheme,
  pythonBackground,
  pythonForeground,
  pythonGutter,
  pythonColors,
} from "./python-theme";

monaco.languages.register({ id: "python" });
monaco.languages.setLanguageConfiguration("python", conf);
monaco.languages.setMonarchTokensProvider("python", {
  ...language,
  brackets: language.brackets.map((pair) => ({ ...pair, token: "bracket" })),
  tokenizer: {
    ...language.tokenizer,
    root: [
      [/#.*$/, "comment"],
      [/\b(from|import)\b/, "keyword", "@imports"],
      [
        /\b(def)(\s+)([A-Za-z_]\w*)(\s*)(\()(\s*)([A-Za-z_]\w*)/,
        [
          "keyword",
          "white",
          "function",
          "white",
          "@brackets",
          "white",
          "parameter",
        ],
      ],
      [/\b(def)(\s+)([A-Za-z_]\w*)/, ["keyword", "white", "function"]],
      [
        /(\()(\s*)([A-Za-z_]\w*)(?=\s*=(?!=))/,
        ["@brackets", "white", "parameter"],
      ],
      [
        /(,)(\s*)([A-Za-z_]\w*)(?=\s*=(?!=))/,
        ["delimiter", "white", "parameter"],
      ],
      [/(\.)([^\W\d]\w*)(?=\s*\()/, ["", "function"]],
      [
        /[A-Za-z_]\w*(?=\s*\()/,
        {
          cases: { "@keywords": "keyword", "@default": "function" },
        },
      ],
      [
        /[A-Za-z_]\w*(?=\.)/,
        {
          cases: { "@keywords": "keyword", "@default": "module" },
        },
      ],
      ...language.tokenizer.root,
    ],
    imports: [
      [/\b(?:import|as)\b/, "keyword"],
      [/#.*$/, "comment", "@pop"],
      [/[A-Za-z_]\w*(?=\s*(?:#.*)?$)/, "module", "@pop"],
      [/[A-Za-z_]\w*/, "module"],
      [/$/, "", "@pop"],
      [/.(?=\s*$)/, "", "@pop"],
      [/./, ""],
    ],
  },
});
monaco.editor.defineTheme(pythonTheme, {
  base: "vs-dark",
  inherit: true,
  colors: {
    ...Object.fromEntries(
      [1, 2, 3, 4, 5, 6].map((level) => [
        "editorBracketHighlight.foreground" + level,
        pythonColors.bracket,
      ]),
    ),
    "editor.background": pythonBackground,
    "editor.foreground": pythonForeground,
    "editorGutter.background": pythonBackground,
    "editorLineNumber.foreground": pythonGutter,
    "editorLineNumber.activeForeground": pythonGutter,
  },
  rules: Object.entries(pythonColors).map(([token, foreground]) => ({
    token,
    foreground: foreground.slice(1),
  })),
});
window.notebookMonaco = monaco;
