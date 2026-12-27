import { HOST_URL } from "./host-url";

const target = new URL(HOST_URL);
const currentParams = new URLSearchParams(window.location.search);

for (const [key, value] of currentParams) {
	target.searchParams.set(key, value);
}

window.location.replace(target);
