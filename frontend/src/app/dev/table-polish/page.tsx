import { notFound } from "next/navigation";
import { TablePolish } from "./TablePolish";

export const metadata = { title: "Table interface polish" };

/** A development page. It does not exist in a production build. */
export default function TablePolishPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TablePolish />;
}
