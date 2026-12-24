import { HttpError } from './authService.js';

export const MAX_CODE_LENGTH = 50_000;
export const MAX_STDIN_LENGTH = 10_000;
export const MAX_OUTPUT_CHARS = 16_384;
export const MAX_TOTAL_PROJECT_CHARS = 500 * 1024;

const LANGUAGE_MAP = {
  python: { language: 'python', filename: 'main.py' },
  cpp: { language: 'c++', filename: 'main.cpp' }
};

let runtimeCache = { expiresAt: 0, versions: new Map() };

async function resolveRuntimeVersion(pistonUrl, targetLanguage) {
  const now = Date.now();
  if (now < runtimeCache.expiresAt && runtimeCache.versions.has(targetLanguage)) {
    return runtimeCache.versions.get(targetLanguage);
  }

  let res;
  try {
    res = await fetch(`${pistonUrl}/api/v2/runtimes`, {
      signal: AbortSignal.timeout(5_000)
    });
  } catch {
    throw new HttpError(
      503,
      'Code execution sandbox is unavailable. Please ensure the sandbox service is running.'
    );
  }

  if (!res.ok) {
    throw new HttpError(503, 'Failed to query available sandbox runtimes.');
  }

  const runtimes = await res.json();
  const nextMap = new Map();
  for (const rt of Array.isArray(runtimes) ? runtimes : []) {
    if (rt?.language && rt?.version && !nextMap.has(rt.language)) {
      nextMap.set(rt.language, rt.version);
    }
  }
  runtimeCache = { expiresAt: now + 60_000, versions: nextMap };

  const resolved = nextMap.get(targetLanguage);
  if (!resolved) {
    throw new HttpError(503, `Sandbox runtime for ${targetLanguage} is not installed.`);
  }
  return resolved;
}

function truncateOutput(text = '') {
  const str = String(text);
  if (str.length <= MAX_OUTPUT_CHARS) {
    return { text: str, truncated: false };
  }
  return {
    text: `${str.slice(0, MAX_OUTPUT_CHARS)}\n...[output truncated at ${MAX_OUTPUT_CHARS} chars]`,
    truncated: true
  };
}

function inlineCppLocalIncludes(source, currentPath, fileMap, visited = new Set(), depth = 0) {
  if (depth > 10) return source;
  return source.replace(/^[ \t]*#include\s+"([^"]+)"[ \t]*$/gm, (fullMatch, incPath) => {
    const clean = incPath.trim().replace(/^\.\//, '');
    if (clean.includes('..') || clean.startsWith('/')) return fullMatch;

    // Resolve relative to current file's folder, or from project root
    const dir = currentPath.includes('/') ? currentPath.slice(0, currentPath.lastIndexOf('/') + 1) : '';
    const candidate = fileMap.get(`${dir}${clean}`.toLowerCase()) || fileMap.get(clean.toLowerCase());
    if (!candidate) return fullMatch;
    if (visited.has(candidate.name.toLowerCase())) return `// already included: ${candidate.name}`;

    visited.add(candidate.name.toLowerCase());
    return inlineCppLocalIncludes(candidate.content, candidate.name, fileMap, visited, depth + 1);
  });
}

export async function executeInSandbox(
  config,
  { language, code, stdin = '', projectFiles = null, entryFileId = null }
) {
  const spec = LANGUAGE_MAP[language];
  if (!spec) {
    throw new HttpError(400, 'Unsupported language.');
  }

  const version = await resolveRuntimeVersion(config.pistonUrl, spec.language);

  let filesPayload = [{ name: spec.filename, content: code }];
  if (Array.isArray(projectFiles) && projectFiles.length > 0) {
    const allowedExt =
      language === 'cpp'
        ? (n) => /\.(cpp|h|hpp)$/i.test(n)
        : (n) => /\.py$/i.test(n);

    const relevant = projectFiles.filter((f) => f && allowedExt(f.name));
    const entry = entryFileId ? relevant.find((f) => f.id === entryFileId) : null;
    const ordered = entry
      ? [{ name: entry.name, content: code }, ...relevant.filter((f) => f.id !== entry.id).map((f) => ({ name: f.name, content: f.plain_text || '' }))]
      : relevant.map((f) => ({ name: f.name, content: f.plain_text || '' }));

    if (ordered.length > 0) {
      let totalChars = 0;
      for (const f of ordered) {
        totalChars += f.content.length;
      }
      if (totalChars > MAX_TOTAL_PROJECT_CHARS) {
        throw new HttpError(400, 'Total project size exceeds sandbox limit.');
      }
      if (language === 'cpp') {
        const fileMap = new Map(ordered.map((f) => [f.name.toLowerCase(), f]));
        const entryName = ordered[0].name;
        const bundled = inlineCppLocalIncludes(
          ordered[0].content,
          entryName,
          fileMap,
          new Set([entryName.toLowerCase()])
        );
        filesPayload = [{ name: entryName, content: bundled }];
      } else {
        filesPayload = ordered;
      }
    }
  }

  let response;
  try {
    response = await fetch(`${config.pistonUrl}/api/v2/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        language: spec.language,
        version,
        files: filesPayload,
        stdin,
        compile_timeout: 10_000,
        run_timeout: 3_000,
        compile_memory_limit: 268_435_456,
        run_memory_limit: 134_217_728
      })
    });
  } catch {
    throw new HttpError(
      503,
      'Code execution sandbox is unavailable. Please ensure the sandbox service is running.'
    );
  }

  if (!response.ok) {
    const errPayload = await response.json().catch(() => ({}));
    const msg = errPayload.message || 'Sandbox execution failed.';
    throw new HttpError(response.status >= 500 ? 503 : 400, msg);
  }

  const data = await response.json();
  const compileOut = truncateOutput(data.compile?.stdout || '');
  const compileErr = truncateOutput(data.compile?.stderr || '');
  const runOut = truncateOutput(data.run?.stdout || '');
  const runErr = truncateOutput(data.run?.stderr || '');

  return {
    language: data.language,
    version: data.version,
    compile: data.compile
      ? {
          code: data.compile.code,
          signal: data.compile.signal,
          stdout: compileOut.text,
          stderr: compileErr.text
        }
      : null,
    run: data.run
      ? {
          code: data.run.code,
          signal: data.run.signal,
          stdout: runOut.text,
          stderr: runErr.text
        }
      : null,
    truncated:
      compileOut.truncated ||
      compileErr.truncated ||
      runOut.truncated ||
      runErr.truncated
  };
}
