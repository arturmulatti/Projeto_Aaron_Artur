const POKEAPI_BASE_URL = "https://pokeapi.co/api/v2/pokemon";

function resolveGameBonus(type) {
  const bonusByType = {
    fire: { code: "RANGE_UP", label: "+1 Alcance de Explosão" },
    electric: { code: "SPEED_UP", label: "+20% Velocidade" },
    water: { code: "BOMB_UP", label: "+1 Bomba Simultânea" },
    grass: { code: "BOMB_UP", label: "+1 Bomba Simultânea" },
  };

  return bonusByType[type] || { code: "BALANCED", label: "Status Equilibrado" };
}

export async function fetchPokemonCharacter(nameOrId) {
  const query = String(nameOrId || "")
    .trim()
    .toLowerCase();
  if (!query) {
    throw new Error("Digite o nome ou número de um Pokémon.");
  }

  try {
    const response = await fetch(
      `${POKEAPI_BASE_URL}/${encodeURIComponent(query)}`,
    );

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error(`Pokémon "${nameOrId}" não encontrado.`);
      }
      throw new Error(
        `Erro ao consultar a PokéAPI (Status: ${response.status}).`,
      );
    }

    const data = await response.json();
    const primaryType = data.types?.[0]?.type?.name || "normal";
    const spriteUrl =
      data.sprites?.front_default ||
      data.sprites?.other?.["official-artwork"]?.front_default ||
      "";

    return {
      id: data.id,
      name: data.name.charAt(0).toUpperCase() + data.name.slice(1),
      type: primaryType,
      sprite: spriteUrl,
      bonus: resolveGameBonus(primaryType),
    };
  } catch (error) {
    console.error("Falha na requisição à PokéAPI:", error);

    if (error instanceof TypeError) {
      throw new Error("Sem conexão com a internet ou API indisponível.");
    }

    throw error;
  }
}

/**
 * Busca 3 Pokémon diferentes do personagem escolhido pelo jogador
 * para atuarem como oponentes na arena.
 */
export async function fetchRivalPokemons(excludeName = "") {
  const chosenIds = new Set();
  const excludedName = String(excludeName).toLowerCase();

  // Sorteia 3 IDs diferentes entre 1 e 1025
  while (chosenIds.size < 3) {
    const randomId = Math.floor(Math.random() * 1025) + 1;
    chosenIds.add(randomId);
  }

  try {
    // Busca os 3 Pokémon simultaneamente
    let rivals = await Promise.all(
      [...chosenIds].map((id) => fetchPokemonCharacter(id)),
    );

    // Remove o Pokémon escolhido pelo jogador
    rivals = rivals.filter(
      (pokemon) => pokemon.name.toLowerCase() !== excludedName,
    );

    // Caso algum sorteado seja o Pokémon do jogador, sorteia outro
    let attempts = 0;

    while (rivals.length < 3 && attempts < 20) {
      attempts++;

      const randomId = Math.floor(Math.random() * 1025) + 1;

      if (chosenIds.has(randomId)) continue;

      chosenIds.add(randomId);

      const pokemon = await fetchPokemonCharacter(randomId);

      const alreadyExists = rivals.some((rival) => rival.name === pokemon.name);

      if (pokemon.name.toLowerCase() !== excludedName && !alreadyExists) {
        rivals.push(pokemon);
      }
    }

    return rivals;
  } catch (error) {
    console.error("Erro ao buscar Pokémon rivais:", error);
    return [];
  }
}
