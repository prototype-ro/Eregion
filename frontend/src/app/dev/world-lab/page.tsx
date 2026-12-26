import { notFound } from "next/navigation";
import { WorldLab } from "./WorldLab";

export const metadata = { title: "World lab" };

/** A development page. It does not exist in a production build. */
export default function WorldLabPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <WorldLab />;
}
