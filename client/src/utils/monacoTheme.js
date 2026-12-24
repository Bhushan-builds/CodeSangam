import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';

let initialized = false;

export function setupMonaco() {
  if (initialized) return;
  initialized = true;

  self.MonacoEnvironment = {
    getWorker() {
      return new editorWorker();
    }
  };

  monaco.editor.defineTheme('graphite-lime', {
    base: 'vs-dark',
    inherit: false,
    rules: [
      { token: '', foreground: 'F4F5F7', background: '0B0D10' },
      { token: 'comment', foreground: '7E8591', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'E9F056', fontStyle: 'bold' },
      { token: 'keyword.control', foreground: 'E9F056', fontStyle: 'bold' },
      { token: 'storage', foreground: 'E9F056' },
      { token: 'type', foreground: 'D7CCC8' },
      { token: 'string', foreground: '9CCC65' },
      { token: 'string.escape', foreground: 'FFB347' },
      { token: 'number', foreground: 'FFB347' },
      { token: 'constant', foreground: 'FFB347' },
      { token: 'delimiter', foreground: 'A6AAB2' },
      { token: 'operator', foreground: 'E9F056' },
      { token: 'identifier', foreground: 'F4F5F7' },
      { token: 'function', foreground: 'FFD54F' },
      { token: 'variable', foreground: 'F4F5F7' },
      { token: 'preprocessor', foreground: 'FF8A65' },
      { token: 'meta.preprocessor', foreground: 'FF8A65' }
    ],
    colors: {
      'editor.background': '#0B0D10',
      'editor.foreground': '#F4F5F7',
      'editorGutter.background': '#17181A',
      'editorLineNumber.foreground': '#6A707A',
      'editorLineNumber.activeForeground': '#E9F056',
      'editorCursor.foreground': '#E9F056',
      'editor.lineHighlightBackground': '#17181A',
      'editor.lineHighlightBorder': '#2A2D32',
      'editor.selectionBackground': '#2F3426',
      'editor.inactiveSelectionBackground': '#23262B',
      'editorIndentGuide.background1': '#22252A',
      'editorIndentGuide.activeBackground1': '#444A36',
      'editorBracketMatch.background': '#2A2D32',
      'editorBracketMatch.border': '#E9F056',
      'editorWidget.background': '#17181A',
      'editorWidget.border': '#2A2D32',
      'focusBorder': '#E9F056',
      'scrollbarSlider.background': '#2A2D3288',
      'scrollbarSlider.hoverBackground': '#434850AA'
    }
  });
}

export { monaco };
