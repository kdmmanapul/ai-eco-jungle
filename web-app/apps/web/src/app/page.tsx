import { JungleLoader } from "../jungle/jungle-loader";

// The live jungle. The page shell is rendered on the server; the 3D view needs a browser and loads on the client.
export default function HomePage() {
  return (
    <main className="fixed inset-0 overflow-hidden">
      <JungleLoader />
    </main>
  );
}
