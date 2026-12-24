export default function ExecutionPanel({
  stdin,
  onStdinChange,
  running,
  execError,
  result,
  open = false,
  onToggle
}) {
  const compileFailed = result?.compile && result.compile.code !== 0;
  const runFailed = result?.run && (result.run.code !== 0 || result.run.signal);

  const statusBadge = running ? (
    <span className="room-meta">Running...</span>
  ) : result ? (
    <span
      className={`status-pill ${
        compileFailed || runFailed ? 'status-warning' : 'status-connected'
      }`}
    >
      {compileFailed
        ? `Compile error (exit ${result.compile.code})`
        : result.run?.signal
          ? `Terminated (${result.run.signal})`
          : `Exit ${result.run?.code ?? 0}`}
    </span>
  ) : null;

  const flashClass =
    running
      ? ''
      : execError || compileFailed || runFailed
        ? 'flash-err'
        : result
          ? 'flash-ok'
          : '';

  return (
    <div className={`exec-dock ${open ? 'open' : 'collapsed'} ${flashClass}`}>
      <div className="exec-dock-bar">
        <button
          type="button"
          className="exec-dock-toggle"
          onClick={onToggle}
          aria-expanded={open}
        >
          <span className="exec-dock-chevron" aria-hidden="true">
            {open ? '▾' : '▸'}
          </span>
          <span className="exec-label">Input &amp; Output</span>
        </button>
        {statusBadge}
      </div>

      {open ? (
        <div className="exec-grid">
          <div className="exec-box">
            <label className="exec-label" htmlFor="room-stdin">
              Input (stdin)
            </label>
            <textarea
              id="room-stdin"
              className="exec-textarea"
              value={stdin}
              onChange={(e) => onStdinChange(e.target.value)}
              placeholder="Optional program input..."
              rows={3}
            />
          </div>

          <div className="exec-box">
            <div className="exec-header">
              <span className="exec-label">Output</span>
            </div>

            <div className="exec-output" role="region" aria-live="polite" aria-label="Execution output">
              {execError ? (
                <pre className="exec-pre exec-pre-warn">{execError}</pre>
              ) : !result ? (
                <pre className="exec-pre exec-pre-muted">Click Run to execute code in the sandbox.</pre>
              ) : (
                <>
                  {result.compile?.stderr ? (
                    <div className="exec-section">
                      <div className="exec-sublabel">Compile Errors</div>
                      <pre className="exec-pre exec-pre-warn">{result.compile.stderr}</pre>
                    </div>
                  ) : null}
                  {result.run?.stdout ? (
                    <div className="exec-section">
                      <div className="exec-sublabel">Stdout</div>
                      <pre className="exec-pre">{result.run.stdout}</pre>
                    </div>
                  ) : null}
                  {result.run?.stderr ? (
                    <div className="exec-section">
                      <div className="exec-sublabel">Runtime Errors (stderr)</div>
                      <pre className="exec-pre exec-pre-warn">{result.run.stderr}</pre>
                    </div>
                  ) : null}
                  {!result.compile?.stderr && !result.run?.stdout && !result.run?.stderr ? (
                    <pre className="exec-pre exec-pre-muted">(no output)</pre>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
