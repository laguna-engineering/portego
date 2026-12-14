import { Avatar } from "../../../src/web/Avatar.tsx";
import { CommentText } from "../../../src/web/CommentText.tsx";
import * as Icons from "../../../src/web/Icons.tsx";
import { RelativeTime } from "../../../src/web/RelativeTime.tsx";
import * as Parts from "./parts/index.tsx";

(window as unknown as { Portego: unknown }).Portego = {
  ...Icons,
  ...Parts,
  Avatar,
  CommentText,
  RelativeTime,
  Icons: Parts.IconSet,
};
