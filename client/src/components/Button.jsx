export default function Button({
  children,
  variant = 'primary',
  type = 'button',
  onClick,
  ...props
}) {
  const variantClass = variant === 'secondary' ? 'btn-secondary' : 'btn-primary';

  return (
    <button
      type={type}
      className={`btn ${variantClass}`}
      onClick={onClick}
      {...props}
    >
      {children}
    </button>
  );
}
