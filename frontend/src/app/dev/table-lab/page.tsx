import { notFound } from "next/navigation";
import { TableLab } from "./TableLab";

export const metadata = { title: "Table lab" };

/** A development page. It does not exist in a production build. */
export default function TableLabPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TableLab />;
}
