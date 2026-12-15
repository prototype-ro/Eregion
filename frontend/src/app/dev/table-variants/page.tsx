import { notFound } from "next/navigation";
import { TableVariants } from "./TableVariants";

export const metadata = { title: "Table variants" };

/** A development page. It does not exist in a production build. */
export default function TableVariantsPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TableVariants />;
}
