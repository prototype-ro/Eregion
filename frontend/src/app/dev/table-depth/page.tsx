import { notFound } from "next/navigation";
import { TableDepth } from "./TableDepth";

export const metadata = { title: "Environment depth" };

/** A development page. It does not exist in a production build. */
export default function TableDepthPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TableDepth />;
}
