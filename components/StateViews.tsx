interface StateViewProps {
  title: string;
  message?: string;
  action?: React.ReactNode;
}

export function StateView({ title, message, action }: StateViewProps) {
  return (
    <div className="state-view" role="status">
      <h3>{title}</h3>
      {message ? <p>{message}</p> : null}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <StateView
      title="Something went wrong"
      message={message}
      action={
        onRetry ? (
          <button className="btn btn-secondary btn-sm" onClick={onRetry} type="button">
            Try again
          </button>
        ) : undefined
      }
    />
  );
}
