import argparse
from pathlib import Path

from .server import ROUTE, create_api_server
from .strategies import export_strategies, load_strategies
from .workshop import export_snapshot, load_workshop


def main():
    parser = argparse.ArgumentParser(description="API et export statique de l’atelier")
    parser.add_argument("--port", type=int, default=4178)
    parser.add_argument("--export", action="store_true")
    parser.add_argument("--freeze", metavar="CLÉ", help="fige la composition d'un candidat (clé de la grille, A ou B) dans "
                        "long_short_stoxx600/resultats/compositions/ ; demande numpy et pandas")
    parser.add_argument("--spread-bps", type=float, default=4.0, help="spread pour --freeze, en bps (défaut 4)")
    parser.add_argument("--cap-pct", type=float, default=10.0, help="plafond par titre pour --freeze, en %% (défaut 10)")
    args = parser.parse_args()
    strategies = load_strategies()
    if args.freeze:
        from .compositions import freeze
        from .errors import ApiError
        try:
            path = freeze(strategies, args.freeze, args.spread_bps, args.cap_pct)
        except ApiError as error:
            parser.exit(1, f"{error}\n")
        print(f"Composition figée : {path.relative_to(Path.cwd()) if path.is_relative_to(Path.cwd()) else path}")
        return
    snapshot = load_workshop()
    if args.export:
        export_snapshot(snapshot)
        export_strategies(strategies)
        return
    with create_api_server(snapshot, args.port, strategies) as api:
        print(f"http://127.0.0.1:{api.server_port}{ROUTE}", flush=True)
        try:
            api.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
