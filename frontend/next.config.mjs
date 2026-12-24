/** @type {import('next').NextConfig} */
const rawBasePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").trim().replace(/\/+$/, "");
const basePath = !rawBasePath || rawBasePath === "/" ? "" : `/${rawBasePath.replace(/^\/+/, "")}`;

const nextConfig = {
  output: "standalone",
  reactStrictMode: true,
  ...(basePath ? { basePath } : {}),
};

export default nextConfig;
