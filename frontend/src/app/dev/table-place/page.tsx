import { notFound } from "next/navigation";
import { TablePlace } from "./TablePlace";

export const metadata = { title: "Table place" };

/** A development page. It does not exist in a production build. */
export default function TablePlacePage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TablePlace />;
}
