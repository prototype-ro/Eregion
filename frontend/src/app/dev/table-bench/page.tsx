import { notFound } from "next/navigation";
import { TableBench } from "./TableBench";

export const metadata = { title: "Table asset bench" };

/** A development page. It does not exist in a production build. */
export default function TableBenchPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TableBench />;
}
