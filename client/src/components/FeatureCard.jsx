export default function FeatureCard({ tag, title, description }) {
  return (
    <article className="feature-card">
      <span className="feature-tag">{tag}</span>
      <h3 className="feature-title">{title}</h3>
      <p className="feature-desc">{description}</p>
    </article>
  );
}
