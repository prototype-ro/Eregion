import { notFound } from "next/navigation";
import { TableFx } from "./TableFx";

export const metadata = { title: "Table effects lab" };

/** A development page. It does not exist in a production build. */
export default function TableFxPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TableFx />;
}
