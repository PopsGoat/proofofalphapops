# Installation (Windows, avec WSL)

Circom, snarkjs et la CLI Stellar marchent bien mieux sous Linux. Sur Windows, le plus simple est WSL (un Ubuntu dans Windows). Compte environ 45 minutes, surtout du temps de compilation.

## 1. Installer WSL et Ubuntu

Dans PowerShell ouvert en administrateur :

```
wsl --install -d Ubuntu
```

Redémarre le PC, ouvre « Ubuntu » depuis le menu Démarrer, choisis un nom d'utilisateur et un mot de passe Linux.

## 2. Paquets de base (dans Ubuntu)

```
sudo apt update && sudo apt install -y build-essential git curl pkg-config libssl-dev libudev-dev
```

## 3. Rust et la cible WebAssembly de Soroban

```
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"
rustup target add wasm32v1-none
```

## 4. CLI Stellar (version conseillée par le hackathon : 30.0.1)

```
cargo install --locked stellar-cli@30.0.1
stellar --version
```

## 5. Node.js 22 (via nvm)

```
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc
nvm install 22
node --version
```

## 6. Circom 2 (compilateur de circuits)

Circom s'installe depuis son dépôt officiel :

```
git clone https://github.com/iden3/circom.git
cd circom
cargo build --release
cargo install --path circom
circom --version   # doit afficher 2.2.x
cd ..
```

## 7. Compte de test Stellar

```
stellar keys generate ghali --network testnet --fund
stellar keys address ghali
```

Cette clé reste sur ton PC. Ne la mets jamais dans le repo.

## 8. Le projet

1. Crée un repo public sur GitHub, par exemple `proofofalpha`, et clone-le dans Ubuntu.
2. Copie dedans les fichiers de ce dossier (`circuits/`, `scripts/`, `package.json`, `.gitignore`, `README.md`).
3. Lance :

```
npm install
npm run day1
```

Si tout va bien, la dernière ligne dit « OK : faux engagement refusé » puis « Terminé ».

## En cas de problème

- `circom: command not found` : relance `source "$HOME/.cargo/env"` ou ouvre un nouveau terminal.
- La compilation de `stellar-cli` échoue : vérifie que l'étape 2 est faite (libssl-dev, pkg-config, libudev-dev).
- Envoie-moi la dernière erreur affichée, je regarde.
