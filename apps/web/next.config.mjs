/** @type {import('next').NextConfig} */
const nextConfig = {
  // El motor usa scripts clásicos globales con estado (window.__engineLoaded);
  // el doble montaje de Strict Mode cargaría el motor dos veces.
  reactStrictMode: false
};

export default nextConfig;
