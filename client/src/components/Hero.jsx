import Button from './Button';
import HeroScene from './HeroScene';
import HeroSolarBackground from './HeroSolarBackground';

export default function Hero({ user, onAction }) {
  return (
    <section id="top" className="hero">
      <HeroSolarBackground />
      <div className="hero-scrim" aria-hidden="true" />
      <div className="container hero-grid">
        <div>
          <div className="hero-badge">Graphite &amp; Lime • Private Sync Rooms</div>
          <h1 className="hero-title">
            Code together in <span className="hero-accent">private rooms</span>,
            run safely, ship faster.
          </h1>
          <p className="hero-subtitle">
            CodeSangam pairs real-time Monaco + Yjs editing with isolated Python
            and C++ sandboxes and server-guarded AI assistance—without exposing
            your code or credentials.
          </p>

          <div className="hero-actions">
            <Button
              variant="primary"
              onClick={() => onAction(user ? 'rooms' : 'auth')}
            >
              Create room
            </Button>
            <Button
              variant="secondary"
              onClick={() => onAction(user ? 'rooms' : 'auth')}
            >
              Join room
            </Button>
          </div>
        </div>

        <HeroScene />
      </div>
    </section>
  );
}
