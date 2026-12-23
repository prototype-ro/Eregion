import { notFound } from "next/navigation";
import { ActionsLab } from "./ActionsLab";

export const metadata = { title: "Actions lab" };

/** A development page. It does not exist in a production build. */
export default function ActionsLabPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <ActionsLab />;
}
