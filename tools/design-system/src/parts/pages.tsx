import type { ReactNode } from "react";
import { ArtifactHeader } from "./artifact.tsx";
import { type FolderRow, Library, Masthead, SearchField } from "./chrome.tsx";
import { ASSETS } from "./core.tsx";
import { ArtifactCard, type CardData, GalleryFilters } from "./gallery.tsx";

/** From src/web/SignIn.tsx. */
export function SignInPage({
  providers = ["Google"],
  logoSrc = ASSETS.logoFull,
}: {
  providers?: string[];
  logoSrc?: string;
}) {
  return (
    <main className="signin">
      <h1>
        <img className="signin-logo" src={logoSrc} alt="Portego" width="160" height="160" />
      </h1>
      <p>Sign in to browse and share artifacts.</p>
      <ul className="providers">
        {providers.map((provider) => (
          <li key={provider}>
            <button type="button">Continue with {provider}</button>
          </li>
        ))}
      </ul>
    </main>
  );
}

/** From src/web/App.tsx and Gallery.tsx: masthead, library and the card grid. */
export function GalleryPage({
  cards,
  folders = [],
  homeCount = 0,
}: {
  cards: CardData[];
  folders?: FolderRow[];
  homeCount?: number;
}) {
  return (
    <>
      <Masthead unread>
        <SearchField />
      </Masthead>
      <main className="shell wide">
        <div className="library-layout">
          <Library
            folders={folders}
            homeCount={homeCount}
            tags={[{ name: "q4" }, { name: "decision" }, { name: "draft" }]}
          />
          <section className="gallery">
            <GalleryFilters />
            <ul className="cards">
              {cards.map((card) => (
                <ArtifactCard key={card.id} card={card} />
              ))}
            </ul>
          </section>
        </div>
      </main>
    </>
  );
}

/** From src/web/ArtifactFull.tsx: header, the artifact's frame and the side panel. */
export function ArtifactPage({
  title,
  children,
  panel,
}: {
  title: string;
  children?: ReactNode;
  panel?: ReactNode;
}) {
  return (
    <div className="full" style={{ height: "100%" }}>
      <Masthead>
        <ArtifactHeader
          title={title}
          version={2}
          folder="Reports"
          panelOpen={Boolean(panel)}
          comments={2}
          meta="2 hours ago · 1.2 KiB"
        />
      </Masthead>
      <div
        className="full-body"
        style={{ display: "grid", gridTemplateColumns: panel ? "minmax(0,1fr) 22rem" : "1fr" }}
      >
        <div className="ds-frame">{children}</div>
        {panel}
      </div>
    </div>
  );
}
