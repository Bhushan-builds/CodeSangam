import { useEffect, useRef, useState } from 'react';
import Button from './Button';

function useReveal() {
  const ref = useRef(null);
  const [visible, setVisible] = useState(() =>
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return undefined;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { threshold: 0.12 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [visible]);

  return [ref, visible];
}

const STEPS = [
  {
    num: '01',
    title: 'Create a room',
    desc: 'Pick Python or C++ and start a private workspace with its own file tree and chat.'
  },
  {
    num: '02',
    title: 'Invite your team',
    desc: 'Share a random invite link. Only verified room members can open, edit, or run code.'
  },
  {
    num: '03',
    title: 'Code and run together',
    desc: 'Edit live with Yjs cursors, execute in the Docker sandbox, and review AI diffs.'
  }
];

export default function LandingLower({ user, onAction }) {
  const [stepsRef, stepsVisible] = useReveal();
  const [previewRef, previewVisible] = useReveal();
  const [ctaRef, ctaVisible] = useReveal();

  return (
    <div className="landing-lower">
      {/* How it works */}
      <section
        ref={stepsRef}
        className={`lower-section reveal ${stepsVisible ? 'is-visible' : ''}`}
        aria-labelledby="how-heading"
      >
        <div className="container">
          <h2 id="how-heading" className="section-heading">
            How it works
          </h2>
          <div className="steps-track">
            <div className="steps-line" aria-hidden="true" />
            {STEPS.map((s) => (
              <article key={s.num} className="step-card">
                <span className="step-num">{s.num}</span>
                <h3 className="feature-title">{s.title}</h3>
                <p className="feature-desc">{s.desc}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* HTML/CSS Editor Preview */}
      <section
        ref={previewRef}
        className={`lower-section reveal ${previewVisible ? 'is-visible' : ''}`}
        aria-labelledby="preview-heading"
      >
        <div className="container">
          <div className="preview-header-row">
            <h2 id="preview-heading" className="section-heading" style={{ margin: 0 }}>
              Inside a CodeSangam room
            </h2>
            <span className="preview-badge">Preview</span>
          </div>

          <div className="preview-window" role="img" aria-label="Static preview of the CodeSangam editor, file explorer, output, and AI panel">
            <div className="preview-topbar">
              <span className="preview-pill">Connected</span>
              <span className="preview-meta">main.py (Python)</span>
              <span className="preview-run">Run</span>
            </div>

            <div className="preview-body">
              <div className="preview-explorer">
                <div className="preview-sublabel">Explorer</div>
                <div className="preview-tree-item">▾ src</div>
                <div className="preview-tree-item indent active">• main.py</div>
                <div className="preview-tree-item indent">• utils.py</div>
              </div>

              <div className="preview-code">
                <pre className="preview-pre">
                  <span className="tok-kw">def</span> <span className="tok-fn">greet</span>(name):{'\n'}
                  {'    '}<span className="tok-kw">return</span> <span className="tok-str">f&quot;Hello, &#123;name&#125;!&quot;</span>
                  <span className="mock-cursor mock-cursor-lime" data-user="alice" />{'\n\n'}
                  print(greet(<span className="tok-str">&quot;CodeSangam&quot;</span>))
                  <span className="mock-cursor mock-cursor-amber" data-user="bob" />
                </pre>
              </div>

              <div className="preview-ai">
                <div className="preview-sublabel">AI Assistant</div>
                <div className="preview-ai-card">
                  <span className="preview-ai-tag">Suggested Change Preview</span>
                  <code className="preview-ai-code">
                    def greet(name: str) -&gt; str:
                  </code>
                  <div className="preview-ai-btns">
                    <span className="preview-btn-accept">Accept</span>
                    <span className="preview-btn-dismiss">Dismiss</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="preview-output">
              <span className="preview-sublabel">Output</span>
              <code className="preview-out-text">Hello, CodeSangam!</code>
            </div>
          </div>
        </div>
      </section>

      {/* Bottom CTA */}
      <section
        ref={ctaRef}
        className={`lower-cta reveal ${ctaVisible ? 'is-visible' : ''}`}
        aria-labelledby="cta-heading"
      >
        <div className="container cta-inner">
          <h2 id="cta-heading" className="cta-title">
            Ready to code in a private room?
          </h2>
          <p className="feature-desc">
            Start a Python or C++ session, or join your team with an invite link.
          </p>
          <div className="cta-actions">
            <Button variant="primary" onClick={() => onAction(user ? 'rooms' : 'auth')}>
              Create room
            </Button>
            <Button variant="secondary" onClick={() => onAction(user ? 'rooms' : 'auth')}>
              Join room
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
