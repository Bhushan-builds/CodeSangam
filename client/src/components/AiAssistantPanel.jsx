import { useState } from 'react';
import Button from './Button';

function renderSafeLines(text) {
  return String(text || '')
    .split('\n')
    .map((line, idx) => (
      <p key={idx} className="ai-line">
        {line || '\u00A0'}
      </p>
    ));
}

export default function AiAssistantPanel({
  onRequestAi,
  getCurrentTargetCode,
  onApplySuggestedCode,
  canApply = true,
  loading,
  aiError,
  aiResult,
  requestedSnapshot,
  onDismissSuggestion
}) {
  const [staleWarning, setStaleWarning] = useState(false);

  const handleAcceptClick = () => {
    if (!aiResult?.suggestedCode) return;
    const currentCode = getCurrentTargetCode();
    if (requestedSnapshot !== null && currentCode !== requestedSnapshot && !staleWarning) {
      setStaleWarning(true);
      return;
    }
    setStaleWarning(false);
    onApplySuggestedCode(aiResult.suggestedCode);
  };

  const handleDismiss = () => {
    setStaleWarning(false);
    onDismissSuggestion();
  };

  return (
    <aside className="ai-panel" aria-label="AI coding assistant">
      {aiResult ? (
        <div className="ai-header">
          <span className="room-meta">
            {aiResult.dailyUsed}/{aiResult.dailyCap} today
          </span>
        </div>
      ) : null}

      <p className="ai-disclosure">
        Sent to an external AI on submit; never auto-applied.
      </p>

      <div className="ai-actions ai-actions-stack">
        <button
          type="button"
          className="ai-action-card"
          onClick={() => {
            setStaleWarning(false);
            onRequestAi('explain_error');
          }}
          disabled={loading}
        >
          <span className="ai-action-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="8" cy="8" r="6" />
              <path d="M8 5.2v3.2M8 10.8h.01" />
            </svg>
          </span>
          <span className="ai-action-copy">
            <strong>Explain error</strong>
            <small>Break down the latest compile or runtime issue.</small>
          </span>
        </button>

        <button
          type="button"
          className="ai-action-card"
          onClick={() => {
            setStaleWarning(false);
            onRequestAi('suggest_fix');
          }}
          disabled={loading}
        >
          <span className="ai-action-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9.5 2.5l4 4L6 14H2v-4l7.5-7.5z" />
            </svg>
          </span>
          <span className="ai-action-copy">
            <strong>Suggest fix</strong>
            <small>Preview a targeted patch before applying.</small>
          </span>
        </button>

        <button
          type="button"
          className="ai-action-card"
          onClick={() => {
            setStaleWarning(false);
            onRequestAi('review_code');
          }}
          disabled={loading}
        >
          <span className="ai-action-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2.5 8s2-4 5.5-4 5.5 4 5.5 4-2 4-5.5 4S2.5 8 2.5 8z" />
              <circle cx="8" cy="8" r="1.8" />
            </svg>
          </span>
          <span className="ai-action-copy">
            <strong>Review code</strong>
            <small>Check clarity, edge cases, and efficiency.</small>
          </span>
        </button>
      </div>

      {loading ? (
        <div className="ai-body">
          <p className="exec-pre exec-pre-muted">Analyzing code on server...</p>
        </div>
      ) : null}

      {!loading && !aiError && !aiResult ? (
        <div className="ai-empty-state">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z" />
            <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" />
          </svg>
          <p>Select code or run it, then ask for help.</p>
        </div>
      ) : null}

      {aiError ? (
        <div className="alert-warning" role="alert">
          {aiError}
        </div>
      ) : null}

      {aiResult && !loading ? (
        <div className="ai-body">
          <div className="ai-explanation" role="region" aria-label="AI explanation">
            {renderSafeLines(aiResult.explanation)}
          </div>

          {aiResult.suggestedCode ? (
            <div className="ai-preview">
              <div className="exec-sublabel">Suggested Change Preview</div>
              <pre className="ai-code-preview">{aiResult.suggestedCode}</pre>

              {staleWarning ? (
                <div className="alert-warning" role="alert">
                  The editor code changed since this suggestion was generated. Click
                  &ldquo;Apply anyway&rdquo; to overwrite, or Dismiss.
                </div>
              ) : null}

              <div className="ai-preview-actions">
                <Button
                  type="button"
                  variant="primary"
                  className="btn btn-primary btn-sm"
                  onClick={handleAcceptClick}
                  disabled={!canApply}
                  title={!canApply ? 'Room is read-only' : undefined}
                >
                  {staleWarning ? 'Apply anyway' : 'Accept'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="btn btn-secondary btn-sm"
                  onClick={handleDismiss}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
