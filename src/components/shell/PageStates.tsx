import Link from "next/link";
import { getWebPrincipal } from "@/modules/identity/interface/web-session";
import { PageHeader } from "./PageHeader";
import { SessionRefresher } from "./SessionRefresher";
import styles from "./PageStates.module.css";

export function ComingSoon({ title, description }: { title: string; description: string }) {
  return (
    <>
      <PageHeader title={title} />
      <section className={styles.tile}>
        <p className={styles.eyebrow}>Coming soon</p>
        <h2 className={styles.heading}>{title} is not built yet</h2>
        <p className={styles.text}>{description}</p>
      </section>
    </>
  );
}

/**
 * "No permission". The access helpers return null both for a role without access and for an
 * expired session, and a menu click re-renders only the page (not the layout that checks the
 * session), so an expired session is renewed here instead of being shown as a 403.
 */
export async function AccessDenied({ what }: { what: string }) {
  if (!(await getWebPrincipal())) return <SessionRefresher inline />;
  return (
    <>
      <PageHeader title="Access denied" />
      <section className={styles.tile} role="alert">
        <p className={`${styles.eyebrow} ${styles.error}`}>403 · Forbidden</p>
        <h2 className={styles.heading}>You don’t have permission to open {what}.</h2>
        <p className={styles.text}>Ask an Admin to give your role access if you need it.</p>
        <Link href="/dashboard" className={styles.link}>
          Go to the dashboard
        </Link>
      </section>
    </>
  );
}
