import FeatureCard from './FeatureCard';
import LandingLower from './LandingLower';
import LandingDepthBg from './LandingDepthBg';

const FEATURES = [
  {
    tag: '01 / PRIVATE ROOMS',
    title: 'Server-Verified Access',
    description:
      'Every room is invite-only with bcrypt-hashed credentials, httpOnly cookies, and per-request permission checks on HTTP and WebSockets.'
  },
  {
    tag: '02 / LIVE SYNC',
    title: 'Flat, Responsive Editor',
    description:
      'Conflict-free collaborative editing powered by Monaco and Yjs with visible remote cursors and automatic PostgreSQL state persistence.'
  },
  {
    tag: '03 / SANDBOX & AI',
    title: 'Isolated Runs & Diffs',
    description:
      'Execute Python and C++ in a network-disabled sandbox with strict resource limits, and review AI suggestions before applying any edit.'
  }
];

export default function Features({ user, onAction }) {
  return (
    <div className="landing-depth-wrap">
      <LandingDepthBg />
      <section id="features" className="features" aria-labelledby="features-heading">
        <div className="container">
          <h2 id="features-heading" className="section-heading">
            Built for focused, secure collaboration
          </h2>
          <div className="features-grid">
            {FEATURES.map((item) => (
              <FeatureCard
                key={item.tag}
                tag={item.tag}
                title={item.title}
                description={item.description}
              />
            ))}
          </div>
        </div>
      </section>
      <LandingLower user={user} onAction={onAction} />
    </div>
  );
}
