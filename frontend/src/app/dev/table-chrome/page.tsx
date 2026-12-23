import { notFound } from "next/navigation";
import { TableChrome } from "./TableChrome";

export const metadata = { title: "Table interface variants" };

/** A development page. It does not exist in a production build. */
export default function TableChromePage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TableChrome />;
}
