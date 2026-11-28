import Link from "next/link";

export default function NotFound() {
  return (
    <div className="container">
      <div className="state-view" style={{ paddingTop: 96 }}>
        <h3>Page not found</h3>
        <p>The page you opened does not exist or may have moved.</p>
        <Link className="btn btn-primary btn-sm" href="/">
          Back to home
        </Link>
      </div>
    </div>
  );
}
