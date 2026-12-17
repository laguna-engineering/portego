// One entry per component: its preview card and its guidelines.
// `render` is plain JavaScript for the preview, with P = window.Portego and h = React.createElement.

const REAL = "This is the app's own component, bundled from";
const STATIC = "Static recreation, hand-written from";

export type Card = {
  name: string;
  group: string;
  height: number;
  subtitle: string;
  /** Pads the preview body; full-width pieces go edge to edge. */
  padded: boolean;
  render: string;
  summary: string;
  source: string;
  usage: string[];
  props: string;
};

export const CARDS: Card[] = [
  {
    name: "Button",
    group: "Core",
    height: 110,
    subtitle:
      "Default, primary, danger, link, disabled, and icon buttons with their tooltip label.",
    padded: true,
    render: `
      h('div',{className:'row'},
      h(P.Button,{variant:'primary'},'Upload'),
      h(P.Button,null,'Cancel'),
      h(P.Button,{variant:'danger'},'Delete'),
      h(P.Button,{variant:'link'},'Reply'),
      h(P.Button,{disabled:true},'Uploading...'),
      h(P.Button,{icon:h(P.EyeIcon)},'Watching'),
      h(P.Button,{icon:h(P.LinkIcon),iconOnly:true},'Copy link'),
      h(P.Button,{icon:h(P.CommentIcon),iconOnly:true,pressed:true},'Versions and comments'),
      h(P.Button,{icon:h(P.BellIcon),iconOnly:true,dot:true},'Notifications, unread'))
    `,
    summary:
      "The app's button: a quiet bordered default, a verdigris primary, a rust danger, a text link, and icon buttons.",
    source: `${STATIC} the \`button\`, \`.primary\`, \`.danger\`, \`.link\` and \`.icon-button\` rules in \`src/web/app.css\`.`,
    usage: [
      "Use one primary button per view, for the action the view exists for (Upload, Comment, Create team).",
      "Icon-only buttons keep their label as children. It shows as a tooltip below and is the accessible name.",
      "`pressed` sets `aria-pressed` for toggles such as the comments panel. `dot` marks unread. `active` marks a set state without a toggle, such as a watched folder.",
      'Disabled buttons drop to 55% opacity. Show progress in the label ("Uploading...").',
    ],
    props: "variant, icon, iconOnly, pressed, active, dot, disabled, type, onClick, children",
  },
  {
    name: "Badge",
    group: "Core",
    height: 70,
    subtitle: "Neutral, solved, unread and live-change badges.",
    padded: true,
    render: `
      h('div',{className:'row'},
      h(P.Badge,null,'v3'), h(P.Badge,null,'archived'), h(P.Badge,null,'private'), h(P.Badge,null,'public link'),
      h(P.Badge,{variant:'solved'},'solved'), h(P.Badge,{variant:'unread'},'not opened'),
      h(P.Badge,{variant:'unread'},'v4 since your visit'), h(P.Badge,{variant:'change'},'new version'))
    `,
    summary: "A small pill after a title: version counts, states and unread reasons.",
    source: `${STATIC} \`.badge\` in \`src/web/app.css\`; the copy comes from \`src/web/ArtifactCard.tsx\`.`,
    usage: [
      "`default` for facts: `v3`, `archived`, `private`, `public link`, `current`.",
      "`solved` for a solved artifact. `unread` for why to open it again: `not opened`, `v4 since your visit`.",
      "`change` for a change that arrived while the gallery was open: `new`, `new version`.",
      "Lowercase text, no icons.",
    ],
    props: "variant, children",
  },
  {
    name: "Chip",
    group: "Core",
    height: 70,
    subtitle: "Filter chips in a fieldset; the selected one takes the accent border.",
    padded: true,
    render: `
      h(P.Chips,{legend:'Filter by status'}, h(P.Chip,{selected:true},'All'), h(P.Chip,null,'Open'), h(P.Chip,null,'Solved'))
    `,
    summary: "A pill toggle for filters; the selected chip takes the accent border.",
    source: `${STATIC} \`.chip\` and \`.chips\` in \`src/web/app.css\`.`,
    usage: [
      "Group chips in `Chips`, which renders a fieldset with a visually hidden legend.",
      "Used for the status filter (All, Open, Solved), the notification tabs, the activity filters, the search scopes and tags.",
    ],
    props: "Chip: selected, onClick, children. Chips: legend, children",
  },
  {
    name: "Icons",
    group: "Core",
    height: 230,
    subtitle: "All 26 glyphs of src/web/Icons.tsx: 16px, stroke 2, currentColor.",
    padded: true,
    render: `
      h(P.Icons)
    `,
    summary: "The 26 line icons of the app, shown together with their export names.",
    source: `${REAL} \`src/web/Icons.tsx\`.`,
    usage: [
      "Each glyph is on `window.Portego` as `<Name>Icon`, for example `Portego.CommentIcon`.",
      "16px, stroke 2, round caps and joins, `currentColor`, no fills. Some take a `size` in px.",
      "Put an icon in a `Button` with `icon`. Do not use emoji or an icon font.",
    ],
    props: "none; each icon is its own component",
  },
  {
    name: "Avatar",
    group: "Core",
    height: 90,
    subtitle: "Initial on an accent tile, or a photo; sizes from the masthead to the profile.",
    padded: true,
    render: `
      h('div',{className:'row'},
      h(P.Avatar,{email:'ana@acme.example',src:null}),
      h(P.Avatar,{email:'ben@acme.example',src:null,size:'2.5rem'}),
      h(P.Avatar,{email:'chen@acme.example',src:null,size:'4.5rem'}))
    `,
    summary: "A member's photo, or the first letter of their email on an accent tile.",
    source: `${REAL} \`src/web/Avatar.tsx\`.`,
    usage: [
      "The masthead shows it in the profile button. Profiles show it at 4.5rem and 5rem.",
      "It is `aria-hidden`: always show the name next to it.",
    ],
    props: "email, src (a URL or null), size (a CSS length)",
  },
  {
    name: "TextField",
    group: "Forms",
    height: 150,
    subtitle: "Label above, full-width input.",
    padded: true,
    render: `
      h('div',{className:'stack'},
      h(P.TextField,{label:'Title',id:'t1',placeholder:'Taken from the document when left empty'}),
      h(P.TextField,{label:'Display name',id:'t2',defaultValue:'Ana Ruiz'}))
    `,
    summary: "A labelled single-line input.",
    source: `${STATIC} \`input\` and \`label\` in \`src/web/app.css\`.`,
    usage: [
      "The label sits above the field in small semibold muted text.",
      'Use a placeholder only for a hint about the default ("Taken from the document when left empty").',
    ],
    props: "label, id, type, placeholder, defaultValue, disabled",
  },
  {
    name: "Select",
    group: "Forms",
    height: 90,
    subtitle: "Native select with the app's border and radius.",
    padded: true,
    render: `
      h(P.Select,{label:'Folder',options:[{value:'',label:'No folder'},{value:'r',label:'Reports'},{value:'n',label:'New folder...'}]})
    `,
    summary: "A labelled native select.",
    source: `${STATIC} \`select\` in \`src/web/app.css\`.`,
    usage: [
      "Used for the gallery sort, the upload folder and the team pickers.",
      "Keep the native control. The app adds no custom arrow.",
    ],
    props: "label, id, options [{value, label}], defaultValue, disabled",
  },
  {
    name: "TextArea",
    group: "Forms",
    height: 120,
    subtitle: "Descriptions and comment drafts.",
    padded: true,
    render: `
      h(P.TextArea,{label:'Description (optional)',rows:3,defaultValue:'Monthly cohorts, churn by plan, and the three changes that moved retention.'})
    `,
    summary: "A labelled multi-line input for descriptions and comment drafts.",
    source: `${STATIC} \`textarea\` in \`src/web/app.css\`.`,
    usage: ['Comment forms add a hint below: "Ctrl + Enter to post", with `kbd` keys.'],
    props: "label, id, rows, placeholder, defaultValue, disabled",
  },
  {
    name: "Toggle",
    group: "Forms",
    height: 70,
    subtitle: "Checkbox with its label after it, and the Show solved switch.",
    padded: true,
    render: `
      h('div',{className:'row'}, h(P.Toggle,{checked:true},'Show archived'), h(P.Toggle,{switch:true,checked:true},'Show solved'))
    `,
    summary: "A checkbox with its label after it, or the switch used for Show solved.",
    source: `${STATIC} \`.toggle\` and \`.solved-switch\` in \`src/web/app.css\`.`,
    usage: [
      'Use the checkbox for filters and options ("Show archived", "Private: only you can see it").',
      "Use `switch` only for the Show solved control in the comments panel.",
    ],
    props: "checked, switch, disabled, children",
  },
  {
    name: "Masthead",
    group: "Chrome",
    height: 200,
    subtitle: "Wordmark, page content, notification bell and profile button; with a notice below.",
    padded: false,
    render: `
      h('div',null,
      h(P.Masthead,{unread:true}, h(P.SearchField)),
      h('div',{style:{height:'24px'}}),
      h(P.Masthead,{notice:'Ben Okafor uploaded version 3. Show it'}, h(P.SearchField)))
    `,
    summary:
      "The sticky top bar on every page: logo, page content, notification bell and profile button.",
    source: `${STATIC} \`src/web/Masthead.tsx\`. The real one connects to live notifications, so this one is static.`,
    usage: [
      "Pass the page's own content as children: `SearchField` in the gallery, `ArtifactHeader` on an artifact.",
      "`unread` shows the accent dot on the bell.",
      "`notice` shows a one-line message below the bar that opens what it names. `alert` shows a message with one action.",
      "The logo is inline in the bundle. `logoSrc` replaces it, e.g. with a deployment's own mark.",
    ],
    props: "email, avatar, children, unread, logoSrc, notice, alert",
  },
  {
    name: "SearchField",
    group: "Chrome",
    height: 420,
    subtitle: "The masthead search with its grouped results.",
    padded: false,
    render: `
      h(P.Masthead,null, h(P.SearchField,{query:'churn',results:[
      {kind:'artifact',title:'Q4 retention report',snippet:'Monthly cohorts, churn by plan, and the three changes',meta:'Reports · Ana Ruiz · 40 minutes ago'},
      {kind:'artifact',title:'Churn interviews',snippet:'Twelve calls with accounts that left in October',meta:'Research · Chen Wei · 3 days ago'},
      {kind:'comment',title:'Ana Ruiz on Q4 retention report',snippet:'“Can we split Starter churn by signup channel?”'},
      {kind:'folder',title:'Churn'}]}))
    `,
    summary: "The masthead search, with its results grouped into artifacts, comments and folders.",
    source: `${STATIC} \`src/web/Search.tsx\`.`,
    usage: [
      'The placeholder names what it searches: "Search artifacts, content, and comments".',
      "Matches are bold in titles and snippets. The first result is selected.",
      'The footer teaches the keys: "↑ ↓ to move · Enter to open · Esc to close".',
      "The app also has scope chips (Everywhere, In a folder, This artifact) and find-in-artifact steps. This component leaves them out.",
    ],
    props: "query, results [{kind, title, snippet, meta}]",
  },
  {
    name: "NotificationBell",
    group: "Chrome",
    height: 420,
    subtitle: "The bell's popover: Watching and Everyone, unread rows, the reason and its action.",
    padded: true,
    render: `
      h('div',{style:{display:'flex',justifyContent:'flex-end',paddingRight:'8px'}}, h(P.NotificationBell,{items:[
      {actor:'Ben Okafor',text:'uploaded version 3 of Q4 retention report',minutesAgo:12,why:'You watch this',action:'Stop watching',unread:true},
      {actor:'Chen Wei',text:'replied on Checkout redesign proposal',minutesAgo:95,why:'A reply to your comment',action:'Watch',unread:true},
      {actor:'Ana Ruiz',text:'marked Incident review: search latency solved',minutesAgo:1500,why:'Watching Incidents',action:'Stop watching Incidents'}]}))
    `,
    summary:
      "The bell's open panel: Watching and Everyone tabs, and recent activity with the reason and one action.",
    source: `${STATIC} \`src/web/NotificationBell.tsx\`.`,
    usage: [
      "Each row is a sentence with the actor as a link, a relative time, why the reader sees it, and one action.",
      "Unread rows carry a 3px accent inset. The bell shows a dot, not a number.",
      'Empty text: "Nothing you watch changed in the last 7 days."',
    ],
    props: "items [{actor, text, minutesAgo, why, action, unread}], everyone",
  },
  {
    name: "Library",
    group: "Gallery",
    height: 430,
    subtitle: "Folders with Home at the root, nested rows, counts and tags.",
    padded: true,
    render: `
      h('div',{style:{maxWidth:'16rem'}}, h(P.Library,{folders:P.data.folders,homeCount:6,selected:'Home',tags:[{name:'q4',selected:true},{name:'decision'},{name:'draft'}]}))
    `,
    summary: "The gallery's folder and tag sidebar, with Home at the root.",
    source: `${STATIC} \`src/web/Library.tsx\`.`,
    usage: [
      '"All artifacts" shows everything. Home holds the artifacts outside folders.',
      "Folders nest with a disclosure button and show their artifact count.",
      "The sidebar collapses to a rail with one button.",
    ],
    props:
      "folders [{name, count, depth, children, expanded}], tags [{name, selected}], selected, homeCount, collapsed",
  },
  {
    name: "GalleryFilters",
    group: "Gallery",
    height: 80,
    subtitle: "Status chips, sort, Show archived and Upload above the cards.",
    padded: true,
    render: `
      h(P.GalleryFilters)
    `,
    summary: "The row above the cards: status chips, sort, Show archived, and Upload.",
    source: `${STATIC} \`src/web/Gallery.tsx\`.`,
    usage: ["Upload is the only primary button on the gallery."],
    props: "status",
  },
  {
    name: "ArtifactCard",
    group: "Gallery",
    height: 420,
    subtitle:
      "src/web/ArtifactCard.tsx itself: unread, new comments, live change, solved, private and archived.",
    padded: true,
    render: `
      h('ul',{className:'cards'}, P.data.cards.map(function(c,i){ return h(P.ArtifactCard,{key:c.id,card:c,selected:i===4}); }))
    `,
    summary:
      "A gallery card: a generated mark, the title with badges, an excerpt, and the meta line.",
    source: `${REAL} \`src/web/ArtifactCard.tsx\`, fed from plain fields.`,
    usage: [
      "The mark is two initials on one of `mark-1` to `mark-4`, picked from the id. A selected card shows a tick instead.",
      "Badges follow the title in this order: live change, unread reason, version, solved, archived, private, public link.",
      "The meta line is creator · created · updated · size, then the comment count, accented when some are new.",
      'Put cards in `<ul class="cards">`.',
    ],
    props:
      "card {id, title, description, creator, createdMinutesAgo, updatedMinutesAgo, byteSize, versionCount, solved, archived, private, publicLink, comments, newComments, seen, change}, selected, onOpen",
  },
  {
    name: "EmptyState",
    group: "Gallery",
    height: 210,
    subtitle: "Dashed block for an empty gallery or a load error.",
    padded: true,
    render: `
      h(P.EmptyState)
    `,
    summary: "A dashed block for an empty gallery or a failed load, with one action.",
    source: `${STATIC} \`src/web/Gallery.tsx\`.`,
    usage: [
      'State the fact, then offer the next step: "No artifacts yet." with "Upload the first one".',
      'For a failed load, show the error and "Try again".',
    ],
    props: "message, action",
  },
  {
    name: "Dialog",
    group: "Overlays",
    height: 360,
    subtitle: "Modal on a 45% black overlay.",
    padded: false,
    render: `
      h(P.Dialog,{title:'Delete this folder?',actions:h(React.Fragment,null,h(P.Button,null,'Cancel'),h(P.Button,{variant:'danger'},'Delete'))},
      h('p',null,'Its 7 artifacts move to Home. Nothing is deleted from them.'))
    `,
    summary:
      "A modal on a 45% black overlay with a title, a close button and right-aligned actions.",
    source: `${STATIC} \`src/web/UploadDialog.tsx\` and \`.dialog\` in \`src/web/app.css\`.`,
    usage: [
      "Dialog titles are sans 600. The close button is a plain ×.",
      "Put Cancel first and the primary or danger action last.",
    ],
    props: "title, children, actions",
  },
  {
    name: "UploadDialog",
    group: "Overlays",
    height: 640,
    subtitle: "The upload form: drop zone, title, description, folder.",
    padded: false,
    render: `
      h(P.UploadDialog,{fileName:'retention-q4.html'})
    `,
    summary: "The upload form: drop zone, title, description and folder.",
    source: `${STATIC} \`src/web/UploadDialog.tsx\`.`,
    usage: [
      'After a file is chosen: "Ready to upload retention-q4.html, 48.2 KiB."',
      'When the title already exists, the actions become "Upload as a separate artifact" and "Add as a new version".',
    ],
    props: "fileName, problem",
  },
  {
    name: "Popover",
    group: "Overlays",
    height: 330,
    subtitle: "Header popovers: the folder picker with search, and the watch levels.",
    padded: true,
    render: `
      h('div',{className:'row',style:{alignItems:'flex-start'}},
      h(P.Popover,{label:'Move to folder',search:'Find a folder',options:[{name:'No folder'},{name:'Reports',selected:true},{name:'Proposals'},{name:'Incidents'}]}),
      h(P.Popover,{label:'Watch',kind:'watch',options:[
      {name:'All activity',hint:'Versions, comments, status changes, and entries',selected:true},
      {name:'New versions only',hint:'Skip comments and entries'},
      {name:'Not watching',hint:'Only replies to your own comments'}]}))
    `,
    summary:
      "A small dialog under a header button, with a list of options; the current one has a tick.",
    source: `${STATIC} \`src/web/Organize.tsx\` and \`src/web/Watch.tsx\`.`,
    usage: [
      "With `search`, it starts with a filter field (the folder and tag pickers).",
      'With `kind="watch"`, each option has a hint line under its name.',
      'A tag carried by some of the selected artifacts is `selected: "mixed"`.',
    ],
    props: "label, kind, search, options [{name, hint, selected}], children",
  },
  {
    name: "SharePopover",
    group: "Overlays",
    height: 360,
    subtitle: "Who can see an artifact, and its public link.",
    padded: true,
    render: `
      h(P.SharePopover,{audience:'link'})
    `,
    summary: "Who can see an artifact, and its public link.",
    source: `${STATIC} \`src/web/Share.tsx\`.`,
    usage: [
      "Three audiences: Only me, Everyone signed in, Anyone with the link. Only me exists only where private artifacts are on.",
      "The public link shows with Copy link and Revoke link, and the consequence of revoking.",
    ],
    props: "audience (private, shared or link)",
  },
  {
    name: "ArtifactHeader",
    group: "Artifact view",
    height: 140,
    subtitle: "Folder link, title with badges, version pill, meta, and the actions.",
    padded: false,
    render: `
      h(P.Masthead,null, h(P.ArtifactHeader,{title:'Q4 retention report',folder:'Reports',version:3,comments:2,panelOpen:true,badges:[{label:'public link'}],meta:'40 minutes ago · 1.2 KiB',filename:'retention-q4.html'}))
    `,
    summary:
      "The artifact's header inside the masthead: folder link, title with badges, version pill, meta and actions.",
    source: `${STATIC} \`src/web/ArtifactFull.tsx\`.`,
    usage: [
      "The bar holds Comments, Copy link, Watch and More, then a divider and Search. From 64rem, Copy link, Watch and More show their labels; below, they are icons with tooltips, and Comments keeps its label.",
      "The version pill, with a clock icon, shows on every artifact and opens the panel at the versions. A phone leaves it out.",
      "More opens a menu: Tags, Move to folder, Mark solved (or Reopen), Share, View markdown (or View preview), Download source, then Archive (or Restore) and Delete. On a phone it also holds Copy link and Watch.",
      "Share shows where public links are on. Where only private artifacts are on, the creator gets Make private or Share with everyone in its place.",
      "Comments carries the number of open threads, up to 99+.",
    ],
    props: "title, folder, version, badges, creator, meta, filename, panelOpen, comments",
  },
  {
    name: "VersionRow",
    group: "Artifact view",
    height: 160,
    subtitle: "Versions list rows; the viewed one takes the accent border.",
    padded: true,
    render: `
      h('section',{className:'versions',style:{maxWidth:'22rem'}}, h('ul',null, P.data.versions.map(function(v){ return h(P.VersionRow,{key:v.number,version:v,compare:!v.selected}); })))
    `,
    summary: "One entry in the versions list; the viewed version takes the accent border.",
    source: `${STATIC} \`src/web/CommentsPanel.tsx\`.`,
    usage: ["The current version has a `current` badge. The other rows offer Compare."],
    props: "version {number, creator, meta, current, selected}, compare",
  },
  {
    name: "CommentThread",
    group: "Artifact view",
    height: 420,
    subtitle: "An open thread with a quote and a reply, and a solved thread folded to one line.",
    padded: true,
    render: `
      h('section',{className:'comments',style:{maxWidth:'22rem'}}, h('ul',null,
      h(P.CommentThread,{comment:P.data.comments[0],focused:true}),
      h(P.CommentThread,{comment:P.data.comments[1]})))
    `,
    summary: "One comment thread, open or solved, with its replies.",
    source: `${STATIC} \`src/web/Comments.tsx\`. Bodies go through the app's own \`CommentText\`.`,
    usage: [
      "An open thread has a Mark as solved button, the quoted selection, the author and time, the body and replies.",
      "A solved thread sits on `surface-sunken`, says who solved it, and folds to one line until its replies are shown.",
      "Comment text supports `*bold*`, `_italic_`, `~struck~`, `code` and links.",
      "Known issue in the app: with Show solved on, a long one-line summary widens the list past the panel.",
    ],
    props: "comment {author, minutesAgo, body, quote, replies, solvedBy}, focused, expanded",
  },
  {
    name: "CommentComposer",
    group: "Artifact view",
    height: 260,
    subtitle: "The comment form with a pending text selection.",
    padded: true,
    render: `
      h('section',{className:'comments',style:{maxWidth:'22rem'}}, h(P.CommentComposer,{quote:'Net revenue retention 108%'}))
    `,
    summary: "The comment form at the bottom of the panel.",
    source: `${STATIC} \`src/web/Comments.tsx\`.`,
    usage: [
      "Selected text in the artifact shows above the field as a quote that can be removed.",
      "The submit button is primary. The hint teaches Ctrl + Enter.",
    ],
    props: "quote, problem",
  },
  {
    name: "CommentsPanel",
    group: "Artifact view",
    height: 1000,
    subtitle: "The side panel: versions, open and solved threads, composer and entries.",
    padded: false,
    render: `
      h('div',{style:{maxWidth:'24rem'}}, h(P.CommentsPanel,{versions:P.data.versions,comments:P.data.comments,statusBar:true,
      entries:[{key:'vote',value:'"Option B"',author:'Ben Okafor',minutesAgo:30},{key:'vote',value:'"Option A"',author:'Dana Lee',minutesAgo:80,guest:true}]}))
    `,
    summary:
      "The side panel of the artifact view: versions, comments, the composer and data entries.",
    source: `${STATIC} \`src/web/CommentsPanel.tsx\`.`,
    usage: [
      "In the app it is 24rem wide and slides in from the right. Here it renders in place.",
      'With solved threads, a bar shows "1 open · 1 solved" and the Show solved switch.',
    ],
    props: "versions, comments, entries, statusBar",
  },
  {
    name: "Entries",
    group: "Artifact view",
    height: 170,
    subtitle: "Data an artifact stored for its readers.",
    padded: true,
    render: `
      h('div',{style:{maxWidth:'22rem'}}, h(P.Entries,{entries:[{key:'vote',value:'"Option B"',author:'Ben Okafor',minutesAgo:30},{key:'vote',value:'"Option A"',author:'Dana Lee',minutesAgo:80,guest:true}]}))
    `,
    summary: "Data an artifact stored for its readers, such as votes, under the comments.",
    source: `${STATIC} \`src/web/Entries.tsx\`.`,
    usage: [
      'The summary counts entries: "2 data entries". Each shows its key in mono, the value, the author and the time.',
      'Guests show as "Dana Lee (guest)" without a link.',
    ],
    props: "entries [{key, value, author, minutesAgo, guest}]",
  },
  {
    name: "DiffView",
    group: "Artifact view",
    height: 330,
    subtitle: "Comparing two versions: highlight mode, colors per change kind, and the minimap.",
    padded: false,
    render: `
      h(P.DiffView,{mode:'inline',rows:[
      {left:'Q4 retention report'},{left:''},
      {kind:'changed',left:'Retention rose from 71% to ',from:'75%',to:'76%',right:' across the quarter.'},
      {left:'Month-2 retention · Churned accounts · Net revenue retention'},
      {kind:'removed',left:'Draft: numbers are not final.'},
      {left:'Churn by plan'},
      {kind:'added',right:'Starter churn split by signup channel.'},
      {left:'What changed'},{left:'The onboarding checklist and annual billing reminders shipped in November.'}]})
    `,
    summary:
      "The comparison of two versions: version selects, the view mode, the changed text and a minimap.",
    source: `${STATIC} \`src/web/ArtifactDiff.tsx\`.`,
    usage: [
      "Highlight mode shows one column with `ins` on `diff-added` and `del` on `diff-removed`. Side by side shows two columns.",
      "The minimap marks each change in `diff-added-mark`, `diff-removed-mark` or `diff-changed-mark`.",
      "The text is the artifact's static text in mono.",
    ],
    props: "mode (inline or split), rows [{kind, left, right, from, to}], from, to",
  },
  {
    name: "ActivityGraph",
    group: "People",
    height: 300,
    subtitle: "A year of actions as cells in five levels.",
    padded: true,
    render: `
      h(P.ActivityGraph)
    `,
    summary: "A year of a member's actions as a grid of cells in five levels.",
    source: `${STATIC} \`src/web/Profile.tsx\`.`,
    usage: [
      "Levels `l0` to `l4` step from `surface-sunken` to full `accent`.",
      "The totals under it count uploads, new versions and comments.",
    ],
    props: "seed, weeks",
  },
  {
    name: "ActivityList",
    group: "People",
    height: 300,
    subtitle: "Recent activity with kind filters.",
    padded: true,
    render: `
      h(P.ActivityList,{items:[
      {when:'Dec 11',kind:'updated',version:3,title:'Q4 retention report',file:'retention-q4.html'},
      {when:'Dec 10',kind:'commented',title:'Checkout redesign proposal',file:'checkout.html'},
      {when:'Dec 8',kind:'created',title:'API migration plan',file:'api-v2.html'}]})
    `,
    summary: "Recent activity on a profile, with kind filters and pages.",
    source: `${STATIC} \`src/web/Member.tsx\`.`,
    usage: [
      'Each row: date, what happened ("Updated to v3"), the artifact title as a link, and the filename in mono.',
    ],
    props: "heading, items [{when, kind, version, title, file}], filter",
  },
  {
    name: "ProfileAccount",
    group: "People",
    height: 320,
    subtitle: "Avatar, email, display name and account links.",
    padded: true,
    render: `
      h(P.ProfileAccount)
    `,
    summary:
      "The account panel of the profile page: avatar, email, display name and account links.",
    source: `${STATIC} \`src/web/Profile.tsx\`.`,
    usage: ["The display name hint says where the name shows and what an empty field means."],
    props: "email, name",
  },
  {
    name: "TeamCard",
    group: "People",
    height: 400,
    subtitle: "A team's members, a guest, and the folders it restricts.",
    padded: true,
    render: `
      h('div',{style:{maxWidth:'40rem'}}, h(P.TeamCard,{name:'Finance',members:[{name:'Ana Ruiz',email:'ana@acme.example'},{name:'Dana Lee',email:'dana@partner.example',guest:true}],folders:['Reports › Quarterly']}))
    `,
    summary: "One team in the settings: members, guests and the folders the team restricts.",
    source: `${STATIC} \`src/web/Teams.tsx\`.`,
    usage: ["Guests carry a `Guest` badge. Adding uses a select and a button in one row."],
    props: "name, members [{name, email, guest}], folders",
  },
  {
    name: "DataTable",
    group: "People",
    height: 200,
    subtitle: "Settings tables: service accounts and invitations.",
    padded: true,
    render: `
      h(P.DataTable,{columns:['Name','Status','Key renewed','Expires','Approved by',''],rows:[
      ['release-bot','Active','2 hours ago','in 6 days','Ana Ruiz',h(P.Button,null,'Disable')],
      ['report-agent','Expired','9 days ago','2 days ago','Ben Okafor',h(P.Button,null,'Disable')]]})
    `,
    summary: "The settings tables for service accounts and invitations.",
    source: `${STATIC} \`src/web/ServiceAccounts.tsx\` and \`src/web/Teams.tsx\`.`,
    usage: ["The last column holds one action per row and has no visible heading."],
    props: "columns, rows",
  },
  {
    name: "GalleryPage",
    group: "Pages",
    height: 760,
    subtitle: "The gallery: masthead with search, folders and the card grid.",
    padded: false,
    render: `
      h(P.GalleryPage,{cards:P.data.cards,folders:P.data.folders,homeCount:6})
    `,
    summary: "The gallery page: masthead with search, the folder sidebar and the card grid.",
    source: `${STATIC} \`src/web/App.tsx\` and \`src/web/Gallery.tsx\`.`,
    usage: ["Compare with `gallery-light.jpg` and `gallery-dark.jpg` in Reference."],
    props: "cards, folders, homeCount",
  },
  {
    name: "ArtifactPage",
    group: "Pages",
    height: 760,
    subtitle: "An artifact under its header, with the versions and comments panel open.",
    padded: false,
    render: `
      h('div',{style:{height:'760px'}}, h(P.ArtifactPage,{title:'Q4 retention report',
      panel:h(P.CommentsPanel,{versions:P.data.versions,comments:P.data.comments})},
      h('div',{style:{padding:'48px 64px',fontFamily:'system-ui,sans-serif'}},
      h('h1',{style:{fontFamily:'inherit',fontWeight:700}},'Q4 retention report'),
      h('p',null,'Retention rose from 71% to 76% across the quarter.'))))
    `,
    summary: "An artifact under its header, with the versions and comments panel open.",
    source: `${STATIC} \`src/web/ArtifactFull.tsx\`.`,
    usage: [
      "The artifact itself renders in a white frame in both themes.",
      "Compare with `artifact-comments.jpg` in Reference.",
    ],
    props: "title, children (the artifact), panel",
  },
  {
    name: "SignInPage",
    group: "Pages",
    height: 480,
    subtitle: "The sign-in page: logo and one button per provider.",
    padded: false,
    render: `
      h(P.SignInPage,{providers:['Google','Acme SSO']})
    `,
    summary: "The sign-in page: the logo and one button per sign-in provider.",
    source: `${STATIC} \`src/web/SignIn.tsx\`.`,
    usage: ['Copy: "Sign in to browse and share artifacts." and "Continue with Google".'],
    props: "providers, logoSrc",
  },
];
