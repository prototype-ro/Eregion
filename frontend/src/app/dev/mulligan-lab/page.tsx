import { notFound } from "next/navigation";
import { MulliganLab } from "./MulliganLab";

export const metadata = { title: "Mulligan lab" };

/** A development page. It does not exist in a production build. */
export default function MulliganLabPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <MulliganLab />;
}
