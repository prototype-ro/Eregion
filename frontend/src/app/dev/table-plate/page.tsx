import { notFound } from "next/navigation";
import { TablePlate } from "./TablePlate";

export const metadata = { title: "Table plate" };

/** A development page. It does not exist in a production build. */
export default function TablePlatePage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TablePlate />;
}
