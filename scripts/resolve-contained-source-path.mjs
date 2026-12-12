import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";

function isWithinDirectory(directory, candidate) {
  const relativePath = path.relative(directory, candidate);
  return relativePath === "" ||
    (relativePath !== ".." &&
      !relativePath.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relativePath));
}

export function resolveContainedSourcePath(repositoryRoot, relativePath) {
  const resolvedRoot = realpathSync(repositoryRoot);
  const candidatePath = path.resolve(resolvedRoot, relativePath);
  if (!isWithinDirectory(resolvedRoot, candidatePath)) {
    throw new Error(`Refusing to copy a path outside the repository: ${relativePath}`);
  }

  let currentPath = resolvedRoot;
  const pathFromRoot = path.relative(resolvedRoot, candidatePath);
  for (const segment of pathFromRoot.split(path.sep).filter(Boolean)) {
    currentPath = path.join(currentPath, segment);
    if (lstatSync(currentPath).isSymbolicLink()) {
      throw new Error(`Refusing to copy a symbolic link: ${relativePath}`);
    }
  }

  const resolvedPath = realpathSync(currentPath);
  if (!isWithinDirectory(resolvedRoot, resolvedPath)) {
    throw new Error(`Refusing to copy a path outside the repository: ${relativePath}`);
  }
  return resolvedPath;
}
