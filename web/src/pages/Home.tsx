import { Link } from 'react-router-dom';
import { BookIcon, LinkIcon, TargetIcon } from '../components/Icons';
import { ScanForm } from '../components/Scan';
import { useDocumentTitle } from '../lib/hooks';

/** Design screen 1. */
export default function Home() {
  useDocumentTitle('');
  return (
    <>
      <section className="hero">
        <div className="hero-inner">
          <div>
            <h1>
              Think before
              <br />
              you click.
            </h1>
            <p className="sub">Paste a link and see the warning signs we find, explained in plain language.</p>
          </div>
          <div className="checker">
            <ScanForm />
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container" style={{ padding: 0 }}>
          <h2 className="center">Everything you need to stay alert online</h2>
          <div className="grid-3">
            <Feature icon={<LinkIcon color="#1F5FD6" />} title="Check links" to="/check" cta="Check a link">
              Paste any link from an email, SMS or chat. We highlight lookalike domains, hidden redirects and other tricks.
            </Feature>
            <Feature icon={<BookIcon color="#1F5FD6" />} title="Learn and protect" to="/learn" cta="Start learning">
              Short, practical guides on spotting phishing, fake login pages and online scams.
            </Feature>
            <Feature icon={<TargetIcon color="#1F5FD6" />} title="Build safer habits" to="/quizzes" cta="Take a quiz">
              Test yourself with quick quizzes and track how your awareness improves over time.
            </Feature>
          </div>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 0 }}>
        <div className="container" style={{ padding: 0 }}>
          <div className="cta">
            <div>
              <h2>Together, we can build a safer digital community.</h2>
              <p>Report scam sites. Our team reviews every report.</p>
            </div>
            <Link className="btn white" to="/report">
              Report a site
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}

function Feature({ icon, title, children, to, cta }: { icon: React.ReactNode; title: string; children: React.ReactNode; to: string; cta: string }) {
  return (
    <div className="card feature">
      <div className="icon">{icon}</div>
      <h3>{title}</h3>
      <p className="lead">{children}</p>
      <Link to={to} className="strong" style={{ display: 'inline-block', marginTop: 14 }}>
        {cta} →
      </Link>
    </div>
  );
}
