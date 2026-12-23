import { notFound } from "next/navigation";
import { CastHoldLab } from "./CastHoldLab";

export const metadata = { title: "Cast hold lab" };

/** A development page. It does not exist in a production build. */
export default function CastHoldLabPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <CastHoldLab />;
}
