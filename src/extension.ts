// extension.ts - Multi-language dependency sync
import * as vscode from 'vscode';
import * as fs from 'fs/promises';
import * as path from 'path';

// Language-specific parsers and updaters
interface LanguageHandler {
  filePattern: string;
  parse: (content: string) => Promise<DependencyInfo[]>;
  update: (content: string, name: string, version: string) => string;
  getLatestVersion: (name: string) => Promise<string | null>;
}

interface DependencyInfo {
  name: string;
  version: string;
  file: string;
  type: string;
  language: string;
}

interface VersionConflict {
  name: string;
  language: string;
  versions: Map<string, string[]>;
}

// Language handlers
const languageHandlers: Record<string, LanguageHandler> = {
  javascript: {
    filePattern: 'package.json',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      const pkg = JSON.parse(content);
      
      for (const [name, version] of Object.entries(pkg.dependencies || {})) {
        deps.push({ name, version: version as string, file: '', type: 'dependencies', language: 'javascript' });
      }
      for (const [name, version] of Object.entries(pkg.devDependencies || {})) {
        deps.push({ name, version: version as string, file: '', type: 'devDependencies', language: 'javascript' });
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const pkg = JSON.parse(content);
      
      if (pkg.dependencies?.[name]) {
        pkg.dependencies[name] = version;
      }
      if (pkg.devDependencies?.[name]) {
        pkg.devDependencies[name] = version;
      }
      
      return JSON.stringify(pkg, null, 2) + '\n';
    },
    getLatestVersion: async (name: string) => {
      try {
        const response = await fetch(`https://registry.npmjs.org/${name}/latest`);
        const data = await response.json() as { version: string };
        return data.version;
      } catch {
        return null;
      }
    }
  },
  
  python: {
    filePattern: 'requirements.txt',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      const lines = content.split('\n');
      
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        
        // Parse: package==1.0.0 or package>=1.0.0
        const match = trimmed.match(/^([a-zA-Z0-9_-]+)\s*([=<>!]+)\s*(.+)$/);
        if (match) {
          deps.push({
            name: match[1],
            version: match[2] + match[3],
            file: '',
            type: 'production',
            language: 'python'
          });
        }
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const lines = content.split('\n');
      
      return lines.map(line => {
        const trimmed = line.trim();
        if (trimmed.startsWith(name)) {
          return `${name}${version}`;
        }
        return line;
      }).join('\n');
    },
    getLatestVersion: async (name: string) => {
      try {
        const response = await fetch(`https://pypi.org/pypi/${name}/json`);
        const data = await response.json() as { info: { version: string } };
        return data.info.version;
      } catch {
        return null;
      }
    }
  },
  
  java: {
    filePattern: 'pom.xml',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      
      // Simple regex-based XML parsing (for production, use a proper XML parser)
      const depRegex = /<dependency>[\s\S]*?<groupId>(.*?)<\/groupId>[\s\S]*?<artifactId>(.*?)<\/artifactId>[\s\S]*?<version>(.*?)<\/version>[\s\S]*?<\/dependency>/g;
      
      let match;
      while ((match = depRegex.exec(content)) !== null) {
        deps.push({
          name: `${match[1]}:${match[2]}`,
          version: match[3],
          file: '',
          type: 'dependency',
          language: 'java'
        });
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const [groupId, artifactId] = name.split(':');
      
      // Find and replace version for this dependency
      const regex = new RegExp(
        `(<dependency>[\\s\\S]*?<groupId>${groupId}<\\/groupId>[\\s\\S]*?<artifactId>${artifactId}<\\/artifactId>[\\s\\S]*?<version>).*?(<\\/version>)`,
        'g'
      );
      
      return content.replace(regex, `$1${version}$2`);
    },
    getLatestVersion: async (name: string) => {
      try {
        const [groupId, artifactId] = name.split(':');
        const response = await fetch(`https://search.maven.org/solrsearch/select?q=g:"${groupId}"+AND+a:"${artifactId}"&rows=1&wt=json`);
        const data = await response.json() as { response: { docs: Array<{ latestVersion?: string }> } };
        return data.response.docs[0]?.latestVersion || null;
      } catch {
        return null;
      }
    }
  },
  
  go: {
    filePattern: 'go.mod',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      const lines = content.split('\n');
      let inRequire = false;
      
      for (const line of lines) {
        const trimmed = line.trim();
        
        if (trimmed.startsWith('require (')) {
          inRequire = true;
          continue;
        }
        
        if (trimmed === ')') {
          inRequire = false;
          continue;
        }
        
        if (inRequire || trimmed.startsWith('require ')) {
          const match = trimmed.match(/^(?:require\s+)?([^\s]+)\s+v?([^\s]+)/);
          if (match) {
            deps.push({
              name: match[1],
              version: match[2],
              file: '',
              type: 'require',
              language: 'go'
            });
          }
        }
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const lines = content.split('\n');
      
      return lines.map(line => {
        if (line.includes(name)) {
          return line.replace(/v?[\d.]+/, version);
        }
        return line;
      }).join('\n');
    },
    getLatestVersion: async (name: string) => {
      try {
        const response = await fetch(`https://proxy.golang.org/${name}/@latest`);
        const data = await response.json() as { Version: string };
        return data.Version;
      } catch {
        return null;
      }
    }
  },
  
  rust: {
    filePattern: 'Cargo.toml',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      const lines = content.split('\n');
      let currentSection = '';
      
      for (const line of lines) {
        const trimmed = line.trim();
        
        if (trimmed.startsWith('[dependencies]')) {
          currentSection = 'dependencies';
          continue;
        }
        if (trimmed.startsWith('[dev-dependencies]')) {
          currentSection = 'dev-dependencies';
          continue;
        }
        if (trimmed.startsWith('[')) {
          currentSection = '';
          continue;
        }
        
        if (currentSection && trimmed && !trimmed.startsWith('#')) {
          const match = trimmed.match(/^([a-zA-Z0-9_-]+)\s*=\s*"([^"]+)"/);
          if (match) {
            deps.push({
              name: match[1],
              version: match[2],
              file: '',
              type: currentSection,
              language: 'rust'
            });
          }
        }
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const lines = content.split('\n');
      
      return lines.map(line => {
        const match = line.match(new RegExp(`^(\\s*${name}\\s*=\\s*")(.*?)(")`));
        if (match) {
          return `${match[1]}${version}${match[3]}`;
        }
        return line;
      }).join('\n');
    },
    getLatestVersion: async (name: string) => {
      try {
        const response = await fetch(`https://crates.io/api/v1/crates/${name}`);
        const data = await response.json() as { crate: { max_version: string } };
        return data.crate.max_version;
      } catch {
        return null;
      }
    }
  },
  
  php: {
    filePattern: 'composer.json',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      const pkg = JSON.parse(content);
      
      for (const [name, version] of Object.entries(pkg.require || {})) {
        deps.push({ name, version: version as string, file: '', type: 'require', language: 'php' });
      }
      for (const [name, version] of Object.entries(pkg['require-dev'] || {})) {
        deps.push({ name, version: version as string, file: '', type: 'require-dev', language: 'php' });
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const pkg = JSON.parse(content);
      
      if (pkg.require?.[name]) {
        pkg.require[name] = version;
      }
      if (pkg['require-dev']?.[name]) {
        pkg['require-dev'][name] = version;
      }
      
      return JSON.stringify(pkg, null, 2) + '\n';
    },
    getLatestVersion: async (name: string) => {
      try {
        const response = await fetch(`https://repo.packagist.org/p2/${name}.json`);
        const data = await response.json() as { packages: Record<string, Record<string, unknown>> };
        const versions = Object.keys(data.packages[name]);
        return versions.filter(v => !v.includes('dev'))[0];
      } catch {
        return null;
      }
    }
  },
  
  ruby: {
    filePattern: 'Gemfile',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      const lines = content.split('\n');
      
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('#') || !trimmed) continue;
        
        const match = trimmed.match(/gem\s+['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]/);
        if (match) {
          deps.push({
            name: match[1],
            version: match[2],
            file: '',
            type: 'gem',
            language: 'ruby'
          });
        }
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const lines = content.split('\n');
      
      return lines.map(line => {
        if (line.includes(`gem '${name}'`) || line.includes(`gem "${name}"`)) {
          return line.replace(/['"]~?>?\s*[\d.]+['"]/, `'${version}'`);
        }
        return line;
      }).join('\n');
    },
    getLatestVersion: async (name: string) => {
      try {
        const response = await fetch(`https://rubygems.org/api/v1/gems/${name}.json`);
        const data = await response.json() as { version: string };
        return data.version;
      } catch {
        return null;
      }
    }
  },
  
  csharp: {
    filePattern: '*.csproj',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      
      // Parse PackageReference elements
      const pkgRegex = /<PackageReference\s+Include="([^"]+)"\s+Version="([^"]+)"/g;
      
      let match;
      while ((match = pkgRegex.exec(content)) !== null) {
        deps.push({
          name: match[1],
          version: match[2],
          file: '',
          type: 'PackageReference',
          language: 'csharp'
        });
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const regex = new RegExp(
        `(<PackageReference\\s+Include="${name}"\\s+Version=")[^"]+(")`,
        'g'
      );
      
      return content.replace(regex, `$1${version}$2`);
    },
    getLatestVersion: async (name: string) => {
      try {
        const response = await fetch(`https://api.nuget.org/v3-flatcontainer/${name.toLowerCase()}/index.json`);
        const data = await response.json() as { versions: string[] };
        return data.versions[data.versions.length - 1];
      } catch {
        return null;
      }
    }
  },
  
  // React Native
  reactnative: {
    filePattern: 'package.json',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      const pkg = JSON.parse(content);
      
      // Check if it's a React Native project
      if (!pkg.dependencies?.['react-native']) {
        return deps;
      }
      
      for (const [name, version] of Object.entries(pkg.dependencies || {})) {
        deps.push({ name, version: version as string, file: '', type: 'dependencies', language: 'reactnative' });
      }
      for (const [name, version] of Object.entries(pkg.devDependencies || {})) {
        deps.push({ name, version: version as string, file: '', type: 'devDependencies', language: 'reactnative' });
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const pkg = JSON.parse(content);
      
      if (pkg.dependencies?.[name]) {
        pkg.dependencies[name] = version;
      }
      if (pkg.devDependencies?.[name]) {
        pkg.devDependencies[name] = version;
      }
      
      return JSON.stringify(pkg, null, 2) + '\n';
    },
    getLatestVersion: async (name: string) => {
      try {
        const response = await fetch(`https://registry.npmjs.org/${name}/latest`);
        const data = await response.json() as { version: string };
        return data.version;
      } catch {
        return null;
      }
    }
  },
  
  // Flutter (Dart)
  flutter: {
    filePattern: 'pubspec.yaml',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      const lines = content.split('\n');
      let currentSection = '';
      
      for (const line of lines) {
        const trimmed = line.trim();
        
        if (trimmed === 'dependencies:') {
          currentSection = 'dependencies';
          continue;
        }
        if (trimmed === 'dev_dependencies:') {
          currentSection = 'dev_dependencies';
          continue;
        }
        if (trimmed.endsWith(':') && !trimmed.startsWith('#')) {
          currentSection = '';
          continue;
        }
        
        if (currentSection && trimmed && !trimmed.startsWith('#')) {
          // Match: package_name: ^1.0.0 or package_name: 1.0.0
          const match = trimmed.match(/^([a-z0-9_]+):\s*[\^~]?([\d.]+)/);
          if (match) {
            deps.push({
              name: match[1],
              version: match[2],
              file: '',
              type: currentSection,
              language: 'flutter'
            });
          }
        }
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const lines = content.split('\n');
      
      return lines.map(line => {
        const match = line.match(new RegExp(`^(\\s*${name}:\\s*)[\^~]?[\\d.]+`));
        if (match) {
          return `${match[1]}^${version}`;
        }
        return line;
      }).join('\n');
    },
    getLatestVersion: async (name: string) => {
      try {
        const response = await fetch(`https://pub.dev/api/packages/${name}`);
        const data = await response.json() as { latest: { version: string } };
        return data.latest.version;
      } catch {
        return null;
      }
    }
  },
  
  // iOS (Swift/CocoaPods)
  ios: {
    filePattern: 'Podfile',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      const lines = content.split('\n');
      
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('#') || !trimmed) continue;
        
        // Match: pod 'AFNetworking', '~> 4.0'
        const match = trimmed.match(/pod\s+['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]/);
        if (match) {
          deps.push({
            name: match[1],
            version: match[2],
            file: '',
            type: 'pod',
            language: 'ios'
          });
        }
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const lines = content.split('\n');
      
      return lines.map(line => {
        if (line.includes(`pod '${name}'`) || line.includes(`pod "${name}"`)) {
          return line.replace(/['"][~>]*\s*[\d.]+['"]/, `'${version}'`);
        }
        return line;
      }).join('\n');
    },
    getLatestVersion: async (name: string) => {
      try {
        const response = await fetch(`https://trunk.cocoapods.org/api/v1/pods/${name}`);
        const data = await response.json() as { version: string };
        return data.version;
      } catch {
        return null;
      }
    }
  },
  
  // iOS (Swift Package Manager)
  swiftpm: {
    filePattern: 'Package.swift',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      
      // Match: .package(url: "https://github.com/Alamofire/Alamofire.git", from: "5.6.0")
      const pkgRegex = /\.package\([^)]*url:\s*"[^"]*\/([^/]+?)(?:\.git)?",\s*(?:from|exact):\s*"([\d.]+)"/g;
      
      let match;
      while ((match = pkgRegex.exec(content)) !== null) {
        deps.push({
          name: match[1],
          version: match[2],
          file: '',
          type: 'package',
          language: 'swiftpm'
        });
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const regex = new RegExp(
        `(\\.package\\([^)]*${name}[^)]*(?:from|exact):\\s*")[\\d.]+("\\))`,
        'g'
      );
      
      return content.replace(regex, `$1${version}$2`);
    },
    getLatestVersion: async (name: string) => {
      // Swift packages often use GitHub releases
      try {
        const response = await fetch(`https://api.github.com/repos/${name}/releases/latest`);
        const data = await response.json() as { tag_name?: string };
        return data.tag_name ? data.tag_name.replace('v', '') : null;
      } catch {
        return null;
      }
    }
  },
  
  // Android (Gradle)
  android: {
    filePattern: 'build.gradle',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      
      // Match: implementation 'androidx.core:core-ktx:1.9.0'
      // Match: implementation "com.squareup.retrofit2:retrofit:2.9.0"
      const depRegex = /(?:implementation|api|testImplementation|androidTestImplementation)\s+['"]([^:'"]+):([^:'"]+):([^'"]+)['"]/g;
      
      let match;
      while ((match = depRegex.exec(content)) !== null) {
        deps.push({
          name: `${match[1]}:${match[2]}`,
          version: match[3],
          file: '',
          type: 'implementation',
          language: 'android'
        });
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const [group, artifact] = name.split(':');
      const regex = new RegExp(
        `((?:implementation|api|testImplementation|androidTestImplementation)\\s+['"]${group}:${artifact}:)[^'"]+(['"])`,
        'g'
      );
      
      return content.replace(regex, `$1${version}$2`);
    },
    getLatestVersion: async (name: string) => {
      try {
        const [groupId, artifactId] = name.split(':');
        const response = await fetch(`https://search.maven.org/solrsearch/select?q=g:"${groupId}"+AND+a:"${artifactId}"&rows=1&wt=json`);
        const data = await response.json() as { response: { docs: Array<{ latestVersion?: string }> } };
        return data.response.docs[0]?.latestVersion || null;
      } catch {
        return null;
      }
    }
  },
  
  // Xamarin
  xamarin: {
    filePattern: 'packages.config',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      
      // Match: <package id="Xamarin.Forms" version="5.0.0.2337" />
      const pkgRegex = /<package\s+id="([^"]+)"\s+version="([^"]+)"/g;
      
      let match;
      while ((match = pkgRegex.exec(content)) !== null) {
        deps.push({
          name: match[1],
          version: match[2],
          file: '',
          type: 'package',
          language: 'xamarin'
        });
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const regex = new RegExp(
        `(<package\\s+id="${name}"\\s+version=")[^"]+(")`,
        'g'
      );
      
      return content.replace(regex, `$1${version}$2`);
    },
    getLatestVersion: async (name: string) => {
      try {
        const response = await fetch(`https://api.nuget.org/v3-flatcontainer/${name.toLowerCase()}/index.json`);
        const data = await response.json() as { versions: string[] };
        return data.versions[data.versions.length - 1];
      } catch {
        return null;
      }
    }
  },
  
  // Ionic (uses package.json but with Capacitor/Cordova plugins)
  ionic: {
    filePattern: 'package.json',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      const pkg = JSON.parse(content);
      
      // Check if it's an Ionic project
      if (!pkg.dependencies?.['@ionic/angular'] && !pkg.dependencies?.['@ionic/react'] && !pkg.dependencies?.['@ionic/vue']) {
        return deps;
      }
      
      for (const [name, version] of Object.entries(pkg.dependencies || {})) {
        deps.push({ name, version: version as string, file: '', type: 'dependencies', language: 'ionic' });
      }
      for (const [name, version] of Object.entries(pkg.devDependencies || {})) {
        deps.push({ name, version: version as string, file: '', type: 'devDependencies', language: 'ionic' });
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const pkg = JSON.parse(content);
      
      if (pkg.dependencies?.[name]) {
        pkg.dependencies[name] = version;
      }
      if (pkg.devDependencies?.[name]) {
        pkg.devDependencies[name] = version;
      }
      
      return JSON.stringify(pkg, null, 2) + '\n';
    },
    getLatestVersion: async (name: string) => {
      try {
        const response = await fetch(`https://registry.npmjs.org/${name}/latest`);
        const data = await response.json() as { version: string };
        return data.version;
      } catch {
        return null;
      }
    }
  },
  
  // Unity (C# packages)
  unity: {
    filePattern: 'manifest.json',
    parse: async (content: string) => {
      const deps: DependencyInfo[] = [];
      const manifest = JSON.parse(content);
      
      for (const [name, version] of Object.entries(manifest.dependencies || {})) {
        deps.push({
          name,
          version: version as string,
          file: '',
          type: 'dependency',
          language: 'unity'
        });
      }
      
      return deps;
    },
    update: (content: string, name: string, version: string) => {
      const manifest = JSON.parse(content);
      
      if (manifest.dependencies?.[name]) {
        manifest.dependencies[name] = version;
      }
      
      return JSON.stringify(manifest, null, 2) + '\n';
    },
    getLatestVersion: async (name: string) => {
      // Unity packages are typically on their own registry
      try {
        const response = await fetch(`https://packages.unity.com/-/v1/search?text=${name}`);
        const data = await response.json() as { objects: Array<{ package?: { version?: string } }> };
        return data.objects[0]?.package?.version ?? null;
      } catch {
        return null;
      }
    }
  }
};

export function activate(context: vscode.ExtensionContext) {
  console.log('Multi-language Dependency Sync is active');

  let scanCommand = vscode.commands.registerCommand('depSync.scanWorkspace', async () => {
    await scanWorkspace();
  });

  let syncCommand = vscode.commands.registerCommand('depSync.syncDependencies', async () => {
    await syncDependencies();
  });

  let updateCommand = vscode.commands.registerCommand('depSync.updateStale', async () => {
    await updateStaleDependencies();
  });

  context.subscriptions.push(scanCommand, syncCommand, updateCommand);
}

async function scanWorkspace() {
  const workspaceFolders = vscode.workspace.workspaceFolders;
  if (!workspaceFolders) {
    vscode.window.showErrorMessage('No workspace folder open');
    return;
  }

  vscode.window.showInformationMessage('Scanning workspace for dependency files...');

  const allFiles = await findDependencyFiles(workspaceFolders[0].uri.fsPath);
  
  if (allFiles.length === 0) {
    vscode.window.showInformationMessage('No dependency files found');
    return;
  }

  const allDeps = await collectAllDependencies(allFiles);
  const conflicts = findConflicts(allDeps);

  if (conflicts.length === 0) {
    vscode.window.showInformationMessage(
      `✓ No conflicts found across ${allFiles.length} dependency files`
    );
  } else {
    showConflictReport(conflicts, allFiles.length);
  }
}

async function syncDependencies() {
  const workspaceFolders = vscode.workspace.workspaceFolders;
  if (!workspaceFolders) return;

  const allFiles = await findDependencyFiles(workspaceFolders[0].uri.fsPath);
  const allDeps = await collectAllDependencies(allFiles);
  const conflicts = findConflicts(allDeps);

  if (conflicts.length === 0) {
    vscode.window.showInformationMessage('No conflicts to sync!');
    return;
  }

  for (const conflict of conflicts) {
    const versions = Array.from(conflict.versions.keys());
    const choice = await vscode.window.showQuickPick(
      versions.map(v => ({
        label: v,
        description: `Used in: ${conflict.versions.get(v)?.join(', ')}`
      })),
      { placeHolder: `[${conflict.language}] Choose version for "${conflict.name}"` }
    );

    if (!choice) {
      vscode.window.showInformationMessage('Sync cancelled');
      return;
    }

    await updateDependencyVersion(conflict.name, choice.label, conflict.language, allDeps);
  }

  vscode.window.showInformationMessage('✓ Dependencies synchronized!');
}

async function updateStaleDependencies() {
  const workspaceFolders = vscode.workspace.workspaceFolders;
  if (!workspaceFolders) return;

  vscode.window.showInformationMessage('Checking for stale dependencies...');

  const allFiles = await findDependencyFiles(workspaceFolders[0].uri.fsPath);
  const allDeps = await collectAllDependencies(allFiles);

  const uniqueDeps = new Map<string, { version: string; language: string }>();
  for (const dep of allDeps) {
    const key = `${dep.language}:${dep.name}`;
    if (!uniqueDeps.has(key)) {
      uniqueDeps.set(key, { version: dep.version, language: dep.language });
    }
  }

  const updates: Array<{ name: string; current: string; latest: string; language: string }> = [];

  for (const [key, { version, language }] of uniqueDeps) {
    const name = key.split(':')[1];
    const handler = languageHandlers[language];
    
    try {
      const latest = await handler.getLatestVersion(name);
      if (latest && latest !== version.replace(/[\^~>=<]/g, '')) {
        updates.push({ name, current: version, latest, language });
      }
    } catch (err) {
      console.error(`Error checking ${name}:`, err);
    }
  }

  if (updates.length === 0) {
    vscode.window.showInformationMessage('All dependencies are up to date!');
    return;
  }

  const selected = await vscode.window.showQuickPick(
    updates.map(u => ({
      label: `[${u.language}] ${u.name}`,
      description: `${u.current} → ${u.latest}`,
      picked: true,
      update: u
    })),
    { canPickMany: true, placeHolder: 'Select dependencies to update' }
  );

  if (!selected || selected.length === 0) return;

  for (const item of selected) {
    await updateDependencyVersion(
      item.update.name,
      item.update.latest,
      item.update.language,
      allDeps
    );
  }

  vscode.window.showInformationMessage(`✓ Updated ${selected.length} dependencies!`);
}

async function findDependencyFiles(rootPath: string): Promise<Array<{ path: string; language: string }>> {
  const files: Array<{ path: string; language: string }> = [];
  
  async function walk(dir: string) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      
      if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === 'target' || entry.name === 'vendor') {
        continue;
      }
      
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else {
        for (const [lang, handler] of Object.entries(languageHandlers)) {
          if (entry.name === handler.filePattern || (handler.filePattern.includes('*') && entry.name.endsWith(handler.filePattern.replace('*', '')))) {
            files.push({ path: fullPath, language: lang });
          }
        }
      }
    }
  }
  
  await walk(rootPath);
  return files;
}

async function collectAllDependencies(files: Array<{ path: string; language: string }>): Promise<DependencyInfo[]> {
  const allDeps: DependencyInfo[] = [];
  
  for (const file of files) {
    const content = await fs.readFile(file.path, 'utf-8');
    const handler = languageHandlers[file.language];
    const deps = await handler.parse(content);
    
    for (const dep of deps) {
      dep.file = file.path;
      allDeps.push(dep);
    }
  }
  
  return allDeps;
}

function findConflicts(deps: DependencyInfo[]): VersionConflict[] {
  const depMap = new Map<string, Map<string, string[]>>();
  
  for (const dep of deps) {
    const key = `${dep.language}:${dep.name}`;
    if (!depMap.has(key)) {
      depMap.set(key, new Map());
    }
    
    const versions = depMap.get(key)!;
    if (!versions.has(dep.version)) {
      versions.set(dep.version, []);
    }
    
    versions.get(dep.version)!.push(path.basename(path.dirname(dep.file)));
  }
  
  const conflicts: VersionConflict[] = [];
  
  for (const [key, versions] of depMap) {
    if (versions.size > 1) {
      const [language, name] = key.split(':');
      conflicts.push({ name, language, versions });
    }
  }
  
  return conflicts;
}

function showConflictReport(conflicts: VersionConflict[], fileCount: number) {
  const items = conflicts.map(c => {
    const versionList = Array.from(c.versions.entries())
      .map(([v, files]) => `${v} (${files.join(', ')})`)
      .join(' | ');
    
    return {
      label: `⚠️ [${c.language}] ${c.name}`,
      description: versionList,
      detail: `${c.versions.size} different versions found`
    };
  });

  vscode.window.showQuickPick(items, {
    placeHolder: `Found ${conflicts.length} conflicts across ${fileCount} files. Run "Sync Dependencies" to fix.`
  });
}

async function updateDependencyVersion(
  depName: string,
  newVersion: string,
  language: string,
  allDeps: DependencyInfo[]
) {
  const filesToUpdate = new Map<string, string>();
  
  for (const dep of allDeps) {
    if (dep.name === depName && dep.language === language && dep.version !== newVersion) {
      if (!filesToUpdate.has(dep.file)) {
        const content = await fs.readFile(dep.file, 'utf-8');
        filesToUpdate.set(dep.file, content);
      }
    }
  }
  
  const handler = languageHandlers[language];
  
  for (const [file, content] of filesToUpdate) {
    const updated = handler.update(content, depName, newVersion);
    await fs.writeFile(file, updated, 'utf-8');
  }
}

export function deactivate() {}