import { notFound } from "next/navigation";
import { TableLight } from "./TableLight";

export const metadata = { title: "Table light" };

/** A development page. It does not exist in a production build. */
export default function TableLightPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TableLight />;
}
