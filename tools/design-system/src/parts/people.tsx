import { Fragment, type ReactNode } from "react";
import { Avatar } from "../../../../src/web/Avatar.tsx";
import { Chip, Chips } from "./core.tsx";

/** From src/web/Profile.tsx: a year of activity as a grid of cells, levels 0 to 4. */
export function ActivityGraph({ seed = 7, weeks = 30 }: { seed?: number; weeks?: number }) {
  let state = seed;
  const random = () => {
    state = (state * 9301 + 49297) % 233280;
    return state / 233280;
  };
  const levels = Array.from({ length: weeks * 7 }, () => {
    const r = random();
    return r < 0.45 ? 0 : r < 0.7 ? 1 : r < 0.85 ? 2 : r < 0.95 ? 3 : 4;
  });
  const months = ["Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const days = ["Mon", "", "Wed", "", "Fri", "", ""];
  return (
    <section className="profile-panel activity-panel" aria-labelledby="activity-heading">
      <div className="activity-head">
        <h2 id="activity-heading">Activity</h2>
        <p className="hint">{levels.filter((l) => l > 0).length * 2} actions in the last year</p>
      </div>
      <div className="activity-scroll">
        <div
          className="activity-grid"
          style={{ gridTemplateColumns: `auto repeat(${weeks}, 1fr)` }}
        >
          <span />
          {Array.from({ length: weeks }, (_, w) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the grid's cells never reorder
            <span className="activity-month" key={`m${w}`}>
              {w % 4 === 0 ? months[(w / 4) % months.length] : ""}
            </span>
          ))}
          {days.map((day, d) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the grid's cells never reorder
            <Fragment key={`d${d}`}>
              <span className="activity-dow">{day}</span>
              {Array.from({ length: weeks }, (_, w) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the grid's cells never reorder
                <span className={`activity-cell l${levels[w * 7 + d]}`} key={`c${w}-${d}`} />
              ))}
            </Fragment>
          ))}
        </div>
      </div>
      <div className="activity-foot">
        <dl className="activity-totals">
          <div>
            <dt>Artifacts uploaded</dt>
            <dd>38</dd>
          </div>
          <div>
            <dt>New versions</dt>
            <dd>112</dd>
          </div>
          <div>
            <dt>Comments</dt>
            <dd>254</dd>
          </div>
        </dl>
        <div className="activity-legend" aria-hidden="true">
          <span>Less</span>
          {[0, 1, 2, 3, 4].map((l) => (
            <span key={l} className={`activity-cell l${l}`} />
          ))}
          <span>More</span>
        </div>
      </div>
    </section>
  );
}

export type HistoryItem = {
  when: string;
  kind: "created" | "updated" | "commented";
  version?: number;
  title: string;
  file: string;
};

/** From src/web/Member.tsx: the activity list on profiles. */
export function ActivityList({
  heading = "Recent activity",
  items,
  filter = "All",
}: {
  heading?: string;
  items: HistoryItem[];
  filter?: string;
}) {
  return (
    <section className="history" aria-label={heading}>
      <div className="history-bar">
        <h2>{heading}</h2>
        <Chips legend="Filter by kind">
          {["All", "Created", "Updated", "Commented"].map((kind) => (
            <Chip key={kind} selected={kind === filter}>
              {kind}
            </Chip>
          ))}
        </Chips>
      </div>
      {items.length === 0 ? <p className="empty">No activity yet.</p> : null}
      <ol className="history-list">
        {items.map((item) => (
          <li key={item.title + item.when}>
            <time>{item.when}</time>
            <span className={`history-kind kind-${item.kind}`}>
              {item.kind === "created"
                ? "Created"
                : item.kind === "updated"
                  ? `Updated to v${item.version}`
                  : "Commented"}
            </span>
            <a className="history-title" href="#artifact">
              {item.title}
            </a>
            <span className="history-file">{item.file}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** From src/web/Profile.tsx: avatar, email, display name and account links. */
export function ProfileAccount({
  email = "ana@acme.example",
  name = "Ana Ruiz",
}: {
  email?: string;
  name?: string;
}) {
  return (
    <section className="profile-panel profile-account" aria-label="Account">
      <Avatar email={email} src={null} size="5rem" />
      <div className="profile-identity">
        <dl>
          <dt>Email</dt>
          <dd>{email}</dd>
        </dl>
        <div className="profile-actions">
          <button type="button">Upload avatar</button>
        </div>
        <p className="hint profile-note">You can zoom and position the image before it is saved.</p>
        <form className="profile-name">
          <label htmlFor="display-name">Display name</label>
          <div className="profile-name-row">
            <input id="display-name" defaultValue={name} />
            <button type="submit">Save</button>
          </div>
          <p className="hint profile-note">
            Shown on your profile, artifacts, and comments. Leave it empty to use {name}.
          </p>
        </form>
      </div>
      <div className="profile-signout">
        <button type="button">Teams</button>
        <button type="button">Sign out</button>
      </div>
    </section>
  );
}

/** From src/web/Teams.tsx: one team with its members and restricted folders. */
export function TeamCard({
  name,
  members,
  folders,
}: {
  name: string;
  members: { name: string; email: string; guest?: boolean }[];
  folders: string[];
}) {
  return (
    <article className="team-card" aria-label={name}>
      <div className="team-row">
        <h2>{name}</h2>
        <button type="button">Rename</button>
        <button type="button">Delete</button>
      </div>
      <h3>Members</h3>
      <ul className="team-list">
        {members.map((member) => (
          <li className="team-row" key={member.email}>
            <span className="team-entry">
              {member.name} <span className="hint">{member.email}</span>
              {member.guest ? <span className="team-badge">Guest</span> : null}
            </span>
            <button type="button">Remove</button>
          </li>
        ))}
      </ul>
      <div className="team-row">
        <select aria-label={`Add a member to ${name}`} defaultValue="">
          <option value="">Add a member...</option>
        </select>
        <button type="button">Add</button>
      </div>
      <h3>Folders</h3>
      {folders.length === 0 ? <p className="hint">This team restricts no folder.</p> : null}
      <ul className="team-list">
        {folders.map((folder) => (
          <li className="team-row" key={folder}>
            <span className="team-entry">{folder}</span>
            <button type="button">Remove</button>
          </li>
        ))}
      </ul>
    </article>
  );
}

/** From src/web/ServiceAccounts.tsx and Teams.tsx: the settings tables. */
export function DataTable({ columns, rows }: { columns: string[]; rows: ReactNode[][] }) {
  return (
    <div className="service-account-table">
      <table>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} aria-label={column === "" ? "Actions" : undefined}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: preview rows never reorder
            <tr key={r}>
              {row.map((cell, c) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: preview rows never reorder
                <td key={c}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
