# Dependency Sync - VS Code Extension

Synchronize and update dependencies across your entire workspace! Perfect for monorepos and multi-package projects.

## Features

- 🔍 **Scan Workspace** - Find all package.json files and detect version conflicts
- 🔄 **Sync Dependencies** - Synchronize mismatched versions across your workspace
- ⬆️ **Update Stale** - Check npm registry and update outdated packages

## Setup Instructions

### 1. Install Prerequisites

You need Node.js and npm installed:
```bash
node --version  # Should be v16 or higher
npm --version
```

### 2. Install VS Code Extension Tools

```bash
npm install -g @vscode/vsce
npm install -g yo generator-code
```

### 3. Create Your Extension Project

```bash
# Create a new folder for your extension
mkdir dependency-sync
cd dependency-sync

# Initialize npm project
npm init -y
```

### 4. Add the Files

Create this folder structure:
```
dependency-sync/
├── src/
│   └── extension.ts    (copy the TypeScript code here)
├── package.json        (copy the package.json config)
├── tsconfig.json       (copy the tsconfig.json)
└── README.md          (this file)
```

**Move the extension.ts code into `src/extension.ts`**

### 5. Install Dependencies

```bash
npm install
```

### 6. Compile the Extension

```bash
npm run compile
```

## Testing Your Extension

### Option 1: Press F5 (Easiest)

1. Open the project folder in VS Code
2. Press `F5` - this opens a new "Extension Development Host" window
3. In the new window, open a workspace with multiple package.json files
4. Press `Ctrl+Shift+P` (or `Cmd+Shift+P` on Mac)
5. Type "Dependency Sync" and try the commands!

### Option 2: Manual Testing

```bash
# Compile with watch mode (auto-recompiles on changes)
npm run watch
```

Then press F5 to launch.

## Using the Extension

### Scan for Conflicts
1. Open Command Palette (`Ctrl+Shift+P`)
2. Run: **"Dependency Sync: Scan for Conflicts"**
3. See a report of any version mismatches

### Synchronize Dependencies
1. Open Command Palette
2. Run: **"Dependency Sync: Synchronize Versions"**
3. Choose which version to use for each conflict
4. Done! All package.json files are updated

### Update Stale Dependencies
1. Open Command Palette
2. Run: **"Dependency Sync: Update Stale Dependencies"**
3. Select which dependencies to update
4. Extension checks npm and updates them

## Packaging for Friends

### Create a .vsix file

```bash
# Package the extension
vsce package

# This creates: dependency-sync-0.1.0.vsix
```

### Send to Friends

Send the `.vsix` file to your friends. They install it with:

```bash
code --install-extension dependency-sync-0.1.0.vsix
```

Or in VS Code:
1. Extensions view (`Ctrl+Shift+X`)
2. Click "..." menu at top
3. Choose "Install from VSIX..."
4. Select your .vsix file

## Publishing to Marketplace (Optional)

If you want everyone to access it:

1. Create a publisher account at https://marketplace.visualstudio.com/
2. Get a Personal Access Token from Azure DevOps
3. Publish:

```bash
vsce login your-publisher-name
vsce publish
```

## Customization Ideas

- Add support for Python (requirements.txt)
- Add support for Go (go.mod)
- Add support for Rust (Cargo.toml)
- Add workspace settings for auto-sync
- Add git integration to create commits
- Add ignore patterns for certain dependencies

## Troubleshooting

**"Cannot find module 'vscode'"**
- Run: `npm install`

**Extension doesn't activate**
- Check the Debug Console in VS Code for errors
- Make sure you compiled: `npm run compile`

**Changes not showing**
- Stop the debug session (Shift+F5)
- Run `npm run compile` again
- Press F5 to restart

## Next Steps

1. Test it with your own projects
2. Add more features based on what you need
3. Share with friends!
4. Consider publishing to the marketplace

Happy coding! 🚀