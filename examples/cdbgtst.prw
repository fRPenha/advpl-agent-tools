#include "protheus.ch"

// Exemplo: soma em laço, sem tocar tabela. Bom para testar breakpoint e variáveis.
User Function CDBGTST()
	Local nI    := 0
	Local nSoma := 0
	For nI := 1 To 5
		nSoma += nI * 10
	Next nI
	MsgInfo("Soma: " + cValToChar(nSoma))
Return nSoma
