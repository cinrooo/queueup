import { getAuth } from "@/server/auth/auth";
import { handleAuthRequest } from "@/server/auth/handler";

const handle = (request: Request) => handleAuthRequest(request, getAuth);

export { handle as GET, handle as POST };
