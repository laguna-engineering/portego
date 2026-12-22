import { useCallback, useEffect, useState } from "react";
import { ArtifactFull } from "./ArtifactFull.tsx";
import type { DisplayName, Provider } from "./api.ts";
import {
  ApiError,
  fetchSession,
  fetchSignInOptions,
  PROXY_PROVIDER_ID,
  proxySignInURL,
  type Session,
  signOut,
  startSignIn,
} from "./api.ts";
import { Gallery } from "./Gallery.tsx";
import { UploadIcon } from "./Icons.tsx";
import { Library } from "./Library.tsx";
import { useLiveEvents } from "./live.ts";
import { Masthead } from "./Masthead.tsx";
import { McpConsent } from "./McpConsent.tsx";
import { McpLogin } from "./McpLogin.tsx";
import { MemberProfile } from "./Member.tsx";
import { Profile } from "./Profile.tsx";
import { artifactPath, galleryPath, ROOT_FOLDER_ID, useRoute } from "./router.ts";
import { SearchField } from "./Search.tsx";
import { NotAdmin, ServiceAccountApproval, ServiceAccountList } from "./ServiceAccounts.tsx";
import { SharedArtifact } from "./SharedArtifact.tsx";
import { SignIn } from "./SignIn.tsx";
import { InvitationList, TeamList } from "./Teams.tsx";
import { Trash } from "./Trash.tsx";
import { type Undo, UndoBar } from "./UndoBar.tsx";
import { UploadDialog } from "./UploadDialog.tsx";

type State =
  | { status: "loading" }
  | { status: "signed-out"; providers: Provider[] }
  | { status: "signed-in"; session: Session }
  | { status: "error"; message: string };

/** Why the callback sent the browser back without a session. */
function refusalMessage(code: string | null): string | null {
  if (!code) return null;
  if (code === "NOT_ADMITTED" || code === "access_denied") {
    return "That account is not allowed to use this service.";
  }
  if (code === "ACCOUNT_NOT_LINKED") {
    return "An account with that address already signs in another way. Ask the people who run this service to connect it.";
  }
  return "Sign-in did not complete. Please try again.";
}

const PROXY_ATTEMPT_KEY = "portego.proxy-sign-in";
const PROXY_RETRY_MS = 60_000;

/**
 * Whether the browser went to the proxy sign-in moments ago. If it is back
 * without a session, sending it again would loop, so the page shows the
 * button instead. Without storage there is no way to tell, so it does the same.
 */
function recentProxyAttempt(): boolean {
  try {
    const at = Number(window.sessionStorage.getItem(PROXY_ATTEMPT_KEY) ?? "0");
    return Date.now() - at < PROXY_RETRY_MS;
  } catch {
    return true;
  }
}

function recordProxyAttempt(at: number | null): void {
  try {
    if (at === null) window.sessionStorage.removeItem(PROXY_ATTEMPT_KEY);
    else window.sessionStorage.setItem(PROXY_ATTEMPT_KEY, String(at));
  } catch {
    // Without storage, recentProxyAttempt already holds the automatic sign-in back.
  }
}

// In localStorage so the sign-out also holds after the proxy's sign-out URL
// reloads the page, in other tabs, and after a browser restart.
const SIGNED_OUT_KEY = "portego.signed-out";

function signedOutEarlier(): boolean {
  try {
    return window.localStorage.getItem(SIGNED_OUT_KEY) !== null;
  } catch {
    return false;
  }
}

function recordSignOut(signedOut: boolean): void {
  try {
    if (signedOut) window.localStorage.setItem(SIGNED_OUT_KEY, "1");
    else window.localStorage.removeItem(SIGNED_OUT_KEY);
  } catch {
    // Without storage, recentProxyAttempt already holds the automatic sign-in back.
  }
}

export function App() {
  const { route, navigate } = useRoute();
  const [state, setState] = useState<State>({ status: "loading" });
  const [refusal, setRefusal] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  // Each delete gets its own bar, with its own time, even with the same message.
  const [undo, setUndo] = useState<{ undo: Undo; at: number } | null>(null);
  const showUndo = useCallback((next: Undo) => setUndo({ undo: next, at: performance.now() }), []);
  const closeUndo = useCallback(() => setUndo(null), []);
  // The artifact view has no bar, so one left from before would come back late.
  useEffect(() => {
    if (route.name === "artifact") setUndo(null);
  }, [route.name]);
  // Read before the effect below removes it from the URL.
  const [arrivedWithError] = useState(() =>
    new URLSearchParams(window.location.search).has("error"),
  );
  const [signedOut, setSignedOut] = useState(signedOutEarlier);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get("error");
    // A failed GitHub connection comes back with an error too. The profile reports it.
    if (!error || params.has("github")) return;
    setRefusal(refusalMessage(error));
    // Keep the message but drop it from the URL, so a reload does not repeat it.
    params.delete("error");
    params.delete("error_description");
    const search = params.size > 0 ? `?${params}` : "";
    window.history.replaceState(null, "", `${window.location.pathname}${search}`);
  }, []);

  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const session = await fetchSession();
      if (session) {
        recordProxyAttempt(null);
        recordSignOut(false);
        setState({ status: "signed-in", session });
        return;
      }
      const { providers } = await fetchSignInOptions();
      setState({ status: "signed-out", providers });
    } catch (error) {
      setState({
        status: "error",
        message: error instanceof ApiError ? error.message : "Could not reach the server.",
      });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Holding the stream here keeps one connection open for the whole visit.
  // Without it, every move between the gallery and an artifact would close the
  // last listener's connection and open another. Signing out drops it.
  useLiveEvents(() => {}, state.status === "signed-in");

  // Sign-in comes back to the page that was asked for. An artifact link sent
  // to someone with no session lands on the artifact, and an interrupted MCP
  // authorization resumes where it stopped. An unknown path has nothing to
  // return to.
  const returnTo =
    route.name === "unknown" ? "/" : `${window.location.pathname}${window.location.search}`;

  // When the proxy is the only way in, the person already signed in to it, so
  // the sign-in page would be one click with no choice. With other providers
  // beside it, after a refusal, or after signing out, the page stays.
  const proxyOnly =
    state.status === "signed-out" &&
    state.providers.length === 1 &&
    state.providers[0]?.id === PROXY_PROVIDER_ID;
  const signInAutomatically =
    proxyOnly && route.name !== "shared" && !arrivedWithError && !signedOut;
  useEffect(() => {
    if (!signInAutomatically || recentProxyAttempt()) return;
    recordProxyAttempt(Date.now());
    window.location.assign(proxySignInURL(returnTo));
  }, [signInAutomatically, returnTo]);

  // The same page whether or not the reader is signed in: it shows only what the link opens.
  if (route.name === "shared") return <SharedArtifact token={route.token} />;

  if (state.status === "loading") {
    return (
      <main className="shell">
        <p className="hint">Loading...</p>
      </main>
    );
  }

  if (state.status === "error") {
    return (
      <main className="shell">
        <p role="alert">{state.message}</p>
        <button type="button" onClick={() => void load()}>
          Try again
        </button>
      </main>
    );
  }

  if (state.status === "signed-out") {
    return (
      <SignIn
        providers={state.providers}
        refusal={refusal}
        onChoose={async (id) => {
          window.location.assign(
            id === PROXY_PROVIDER_ID ? proxySignInURL(returnTo) : await startSignIn(id, returnTo),
          );
        }}
      />
    );
  }

  const { session } = state;
  const serviceAccounts = session.features.serviceAccounts === true;
  const teams = session.features.teams === true;
  const admin = session.user.admin === true;
  const guest = session.user.guest === true;

  const handleSignOut = async () => {
    await signOut();
    recordSignOut(true);
    setSignedOut(true);
    // A sign-in proxy would sign the person straight back in, so its own
    // session has to end as well, where the deployment says how.
    const signOutUrl = await fetchSignInOptions().then(
      (options) => options.signOutUrl,
      () => null,
    );
    if (signOutUrl) {
      window.location.assign(signOutUrl);
      return;
    }
    await load();
    navigate("/");
  };

  const setAvatar = (avatar: string | null) =>
    setState({ status: "signed-in", session: { ...session, user: { ...session.user, avatar } } });

  const setNames = (names: DisplayName) =>
    setState({ status: "signed-in", session: { ...session, user: { ...session.user, ...names } } });

  const masthead = (
    <Masthead
      email={session.user.email}
      avatar={session.user.avatar}
      onHome={() => navigate("/")}
      onProfile={() => navigate("/profile")}
      onProfilePage={route.name === "profile"}
      onOpenArtifact={(id, target) => navigate(artifactPath(id, target))}
      onOpenTrash={() => navigate("/trash")}
      menu={
        route.name === "gallery"
          ? (close) => (
              <button
                type="button"
                className="menu-row"
                onClick={() => {
                  close();
                  setUploading(true);
                }}
              >
                <UploadIcon />
                Upload an artifact
              </button>
            )
          : undefined
      }
    >
      {route.name === "gallery" ? (
        <SearchField
          initialQuery={route.query}
          folderId={route.folderId !== ROOT_FOLDER_ID ? route.folderId : null}
          archived={route.archived}
          onOpenArtifact={(id, target) => navigate(artifactPath(id, target))}
          onOpenGallery={(filters) => navigate(galleryPath({ ...route, ...filters }))}
        />
      ) : null}
    </Masthead>
  );

  // The artifact view gives the artifact every pixel the masthead does not
  // need. The masthead carries the artifact's own chrome there, so the view
  // renders it itself.
  if (route.name === "artifact") {
    return (
      <ArtifactFull
        key={route.id}
        id={route.id}
        versionId={route.versionId}
        commentId={route.commentId}
        find={route.find}
        onLinkShown={() => navigate(artifactPath(route.id), { replace: true })}
        email={session.user.email}
        avatar={session.user.avatar}
        currentUserId={session.user.id}
        privateArtifacts={session.features.privateArtifacts && !guest}
        publicLinks={session.features.publicLinks && !guest}
        onHome={() => navigate("/")}
        onOpenFolder={(folderId) => navigate(galleryPath({ folderId }))}
        onOpenGallery={(filters) => navigate(galleryPath(filters))}
        onOpenArtifact={(id, target) => navigate(artifactPath(id, target))}
        onProfile={() => navigate("/profile")}
        onOpenTrash={() => navigate("/trash")}
        onDeleted={(deleted, folderId) => {
          showUndo(deleted);
          navigate(galleryPath({ folderId: folderId ?? ROOT_FOLDER_ID }));
        }}
      />
    );
  }

  // The masthead sits outside the column so it spans the window on every page,
  // which is the width it has on the artifact view. Moving between the two
  // leaves it where it was.
  return (
    <>
      {masthead}

      <main className={route.name === "gallery" || route.name === "trash" ? "shell wide" : "shell"}>
        {route.name === "trash" ? (
          <div className="library-layout">
            <Library
              folderId={null}
              tagIds={[]}
              onFilter={(filters) => navigate(galleryPath(filters))}
              guest={guest}
              trashOpen
              onOpenTrash={() => navigate("/trash")}
              onDeleted={showUndo}
            />
            <Trash admin={admin} />
          </div>
        ) : null}

        {route.name === "gallery" ? (
          <div className="library-layout">
            <Library
              folderId={route.folderId}
              tagIds={route.tagIds}
              onFilter={(filters) => navigate(galleryPath({ ...route, ...filters }))}
              guest={guest}
              onOpenTrash={() => navigate("/trash")}
              onDeleted={showUndo}
            />
            <Gallery
              filters={route}
              onFilter={(filters, options) =>
                navigate(galleryPath({ ...route, ...filters }), {
                  replace: options?.replace ?? false,
                })
              }
              onOpen={(id) => navigate(artifactPath(id))}
              onUpload={() => setUploading(true)}
              onDeleted={showUndo}
            />
          </div>
        ) : null}

        {route.name === "profile" ? (
          <Profile
            userId={session.user.id}
            email={session.user.email}
            displayName={session.user.displayName}
            defaultName={session.user.defaultName}
            avatar={session.user.avatar}
            onAvatarChange={setAvatar}
            onDisplayNameChange={setNames}
            githubAccounts={session.features.githubAccounts === true}
            onSignOut={handleSignOut}
            onOpenArtifact={(id, target) => navigate(artifactPath(id, target))}
            {...(serviceAccounts && admin
              ? { onOpenServiceAccounts: () => navigate("/settings/service-accounts") }
              : {})}
            {...(teams && admin
              ? {
                  onOpenTeams: () => navigate("/settings/teams"),
                  onOpenInvitations: () => navigate("/settings/invitations"),
                }
              : {})}
          />
        ) : null}

        {route.name === "service-accounts" && serviceAccounts ? (
          admin ? (
            <ServiceAccountList teams={teams} />
          ) : (
            <NotAdmin />
          )
        ) : null}

        {route.name === "service-account-approval" && serviceAccounts ? (
          admin ? (
            <ServiceAccountApproval
              key={route.id}
              id={route.id}
              teams={teams}
              onDone={() => navigate("/settings/service-accounts")}
            />
          ) : (
            <NotAdmin />
          )
        ) : null}

        {route.name === "teams" && teams ? admin ? <TeamList /> : <NotAdmin what="teams" /> : null}

        {route.name === "invitations" && teams ? (
          admin ? (
            <InvitationList />
          ) : (
            <NotAdmin what="invitations" />
          )
        ) : null}

        {route.name === "member" ? (
          <MemberProfile
            key={route.id}
            userId={route.id}
            onOpenArtifact={(id, target) => navigate(artifactPath(id, target))}
          />
        ) : null}

        {route.name === "mcp-login" ? <McpLogin query={route.query} /> : null}

        {route.name === "mcp-consent" ? <McpConsent query={route.query} /> : null}

        {route.name === "unknown" ||
        (!serviceAccounts &&
          (route.name === "service-accounts" || route.name === "service-account-approval")) ||
        (!teams && (route.name === "teams" || route.name === "invitations")) ? (
          <section className="empty">
            <p>That page does not exist.</p>
            <button type="button" onClick={() => navigate("/")}>
              Back to the gallery
            </button>
          </section>
        ) : null}
      </main>

      {uploading ? (
        <UploadDialog
          maxUploadBytes={session.limits.maxUploadBytes}
          privateArtifacts={session.features.privateArtifacts && !guest}
          defaultVisibility={session.features.defaultVisibility}
          guest={guest}
          initialFolderId={
            route.name === "gallery" && route.folderId !== ROOT_FOLDER_ID ? route.folderId : null
          }
          onClose={() => setUploading(false)}
          onUploaded={(artifact) => {
            setUploading(false);
            navigate(artifactPath(artifact.id));
          }}
        />
      ) : null}

      {undo ? (
        <UndoBar
          key={undo.at}
          undo={undo.undo}
          onOpenTrash={() => {
            setUndo(null);
            navigate("/trash");
          }}
          onDone={closeUndo}
        />
      ) : null}
    </>
  );
}
