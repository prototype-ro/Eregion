import { notFound } from "next/navigation";
import { TableProof } from "./TableProof";

export const metadata = { title: "Table proof" };

/** A development page. It does not exist in a production build. */
export default function TableProofPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <TableProof />;
}
