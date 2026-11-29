import '@/styles/dashboard.css';

export default function NotFound() {
  return (
    <main id="main" className="center-canvas" style={{ minHeight: '100vh' }}>
      <section className="panel-white" style={{ maxWidth: 640, margin: '40px auto' }}>
        <h1 className="greeting-title">Not found</h1>
        <p className="greeting-sub">This repository or run is not available to both you and the Flakeprint app installation.</p>
        <p>
          <a className="tab-pill active" href="/repos">
            Back to Projects
          </a>
        </p>
      </section>
    </main>
  );
}
