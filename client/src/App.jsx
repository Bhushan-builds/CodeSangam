import { useEffect, useState } from 'react';
import Navbar from './components/Navbar';
import Hero from './components/Hero';
import Features from './components/Features';
import Footer from './components/Footer';
import AuthPanel from './components/AuthPanel';
import RoomsDashboard from './components/RoomsDashboard';
import { authApi } from './services/api';

function getInitialInvite() {
  const params = new URLSearchParams(window.location.search);
  return params.get('invite') || '';
}

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [inviteToken] = useState(getInitialInvite);
  const [view, setView] = useState(() => (getInitialInvite() ? 'auth' : 'landing'));
  const [inRoom, setInRoom] = useState(false);

  useEffect(() => {
    let active = true;

    const syncSession = () => {
      authApi
        .me()
        .then((data) => {
          if (!active) return;
          setUser((prev) => {
            if (prev && prev.id !== data.user.id) {
              setView('rooms');
            }
            return data.user;
          });
          if (inviteToken) {
            setView('rooms');
          }
        })
        .catch(() => {
          if (!active) return;
          setUser(null);
          setView((prevView) => (prevView === 'rooms' ? 'auth' : prevView));
        })
        .finally(() => {
          if (active) setCheckingAuth(false);
        });
    };

    syncSession();

    const handleStorage = (e) => {
      if (e.key === 'codesangam_session_sync') {
        syncSession();
      }
    };
    const handleFocus = () => {
      syncSession();
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', handleFocus);

    return () => {
      active = false;
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', handleFocus);
    };
  }, [inviteToken]);

  const notifyOtherTabs = () => {
    try {
      localStorage.setItem('codesangam_session_sync', String(Date.now()));
    } catch {
      // Ignore storage restrictions
    }
  };

  const handleAuthenticated = (authedUser) => {
    setUser(authedUser);
    setView('rooms');
    notifyOtherTabs();
  };

  const handleLogout = async () => {
    try {
      await authApi.logout();
    } finally {
      setUser(null);
      setView('landing');
      notifyOtherTabs();
    }
  };

  const isInsideRoom = view === 'rooms' && Boolean(user) && inRoom;

  return (
    <div className="page-shell">
      {!isInsideRoom ? (
        <Navbar
          user={user}
          view={view}
          onNavigate={(nextView) => setView(nextView)}
          onLogout={handleLogout}
        />
      ) : null}

      <main>
        {checkingAuth ? (
          <section className="section-pad">
            <div className="container">
              <p className="feature-desc">Checking session...</p>
            </div>
          </section>
        ) : view === 'auth' && !user ? (
          <AuthPanel
            onAuthenticated={handleAuthenticated}
            onBack={() => setView('landing')}
          />
        ) : view === 'rooms' && user ? (
          <RoomsDashboard
            key={user.id}
            user={user}
            initialInviteToken={inviteToken}
            onLogout={handleLogout}
            onRoomChange={setInRoom}
            onSessionMismatch={(nextUser) => {
              setUser(nextUser);
              if (!nextUser) setView('auth');
            }}
          />
        ) : (
          <>
            <Hero user={user} onAction={(target) => setView(target)} />
            <Features user={user} onAction={(target) => setView(target)} />
          </>
        )}
      </main>

      {!isInsideRoom ? <Footer /> : null}
    </div>
  );
}
