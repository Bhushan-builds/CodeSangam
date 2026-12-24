import Button from './Button';

export default function Navbar({ user, view, onNavigate, onLogout }) {
  return (
    <header className="navbar">
      <div className="container navbar-inner">
        <a
          href="#top"
          className="brand"
          aria-label="CodeSangam home"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('landing');
          }}
        >
          <span className="brand-mark" aria-hidden="true">
            &lt;/&gt;
          </span>
          <span>CodeSangam</span>
        </a>

        <nav className="nav-links" aria-label="Primary navigation">
          {view === 'landing' ? (
            <>
              <a href="#features" className="nav-link">
                Features
              </a>
              <a href="#security" className="nav-link">
                Security
              </a>
            </>
          ) : null}

          {user ? (
            <>
              <Button
                variant="secondary"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigate('rooms')}
              >
                Rooms ({user.username})
              </Button>
              <Button
                variant="secondary"
                className="btn btn-secondary btn-sm"
                onClick={onLogout}
              >
                Log out
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              className="btn btn-primary btn-sm"
              onClick={() => onNavigate('auth')}
            >
              Sign in
            </Button>
          )}
        </nav>
      </div>
    </header>
  );
}
